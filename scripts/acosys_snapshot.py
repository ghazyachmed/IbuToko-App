#!/usr/bin/env python3
"""
Ekspor snapshot ACOSYS (Gading & Palur) ke JSON untuk app Toko Santri.

Membaca HANYA dari MySQL restore lokal yang terisolasi (container Docker
`acosys-restore`, --network none) — tidak pernah dari ACOSYS produksi.
Hasilnya ditulis di luar repo (default: ~/Ghazy/ACOSYS-Data/snapshot/) karena
berisi data keuangan asli. Jangan commit / deploy file hasilnya.

Tabel yang sengaja TIDAK dibaca: pengguna, wewenang, maswewenang (kata sandi &
hak akses), customer (data pribadi), tmp* , kolom PICTURE.

Pakai:  python3 -I scripts/acosys_snapshot.py [--out PATH] [--window-days 365]
        [--branches Gading,Palur] [--db Gading=nama_db] [--source Gading=label]

MySQL yang dibaca: env ACOSYS_MYSQL (mis. "mysql -h 127.0.0.1 -uroot" di
GitHub Actions); bila kosong, container Docker lokal `acosys-restore`.
"""
import argparse
import json
import os
import re
import shlex
import subprocess
from collections import defaultdict
from datetime import date, datetime, timedelta

CONTAINER = "acosys-restore"
BRANCHES = {
    "Gading": {"db": "acosys_gading", "code": "gdg", "upper": "GDG",
               "source": "E:\\data_acosys\\toko_santri_gading231026"},
    "Palur": {"db": "acosys_palur", "code": "plr", "upper": "PLR",
              "source": "E:\\data_acosys\\santri_palur 271026 - Copy"},
}


def mysql_cmd():
    """Perintah klien MySQL: env ACOSYS_MYSQL, atau Docker lokal (default)."""
    custom = os.environ.get("ACOSYS_MYSQL")
    return shlex.split(custom) if custom else ["docker", "exec", CONTAINER, "mysql"]


def query(db, sql):
    """Jalankan query (baca saja) dan kembalikan list of dict."""
    out = subprocess.run(
        [*mysql_cmd(), "--batch", "--default-character-set=latin1", db, "-e", sql],
        check=True, capture_output=True,
    ).stdout.decode("latin-1")
    lines = out.rstrip("\n").split("\n")
    if not lines or not lines[0]:
        return []
    head = lines[0].split("\t")
    unesc = lambda v: None if v == "NULL" else v.replace("\\t", "\t").replace("\\n", " ").replace("\\\\", "\\")
    return [dict(zip(head, map(unesc, line.split("\t")))) for line in lines[1:]]


num = lambda v: float(v) if v not in (None, "") else 0.0
day = lambda v: (v or "")[:10]
clean = lambda v: re.sub(r"\s+", " ", (v or "").strip())
safe_id = lambda v: re.sub(r"[^A-Za-z0-9]+", "-", v).strip("-")
r2 = lambda v: round(v * 100) / 100


def export_branch(branch, cfg, window_days):
    db, code, upper = cfg["db"], cfg["code"], cfg["upper"]

    as_of = query(db, "select max(TGL) t from penjualan where TGL <= now()")[0]["t"]
    as_of_d = datetime.strptime(as_of[:10], "%Y-%m-%d").date()
    since = (as_of_d - timedelta(days=window_days)).isoformat()
    move_since = (as_of_d - timedelta(days=120)).isoformat()

    suppliers = {r["KODE"]: clean(r["NAMA"]) for r in query(db, "select KODE, NAMA from supplier")}
    sup_name = lambda k: suppliers.get(k) or ("UMUM (tanpa kode)" if k in (None, "", "0") else k)
    kel = {r["KODE"]: clean(r["KETERANGAN"]).title() for r in query(db, "select KODE, KETERANGAN from jenisbarang")}

    barang = query(db, """select KODE, KEL, NAMA, SAT, SAT2, KONVSAT2, SUPPLIER, HARGABELI, HPP,
        HARGAJUAL1, MINQTY, REORDER, ACTIVE from barang""")
    totals = {r["KODE"]: r for r in query(db, """select KODE,
        sum(BRGIN*if(KONVSAT>0,KONVSAT,1)) i, sum(BRGOUT*if(KONVSAT>0,KONVSAT,1)) o, max(TGL) last
        from stock group by KODE""")}

    # Riwayat beli (12 terakhir per barang).
    beli = defaultdict(list)
    for r in query(db, """select d.KODE, d.FAKTUR, d.TGL, d.QTY, d.SAT, d.KONVSAT, d.HARGA, d.DISC, p.SUPPLIER
        from detailbeli d left join pembelian p on p.FAKTUR = d.FAKTUR order by d.TGL desc"""):
        if len(beli[r["KODE"]]) < 12:
            beli[r["KODE"]].append(r)

    # Gerak stok 120 hari terakhir, dirangkum per hari & jenis.
    moves = defaultdict(list)
    for r in query(db, f"""select KODE, date(TGL) d, SANDI, min(FAKTUR) faktur, count(*) n,
        sum(BRGIN*if(KONVSAT>0,KONVSAT,1)) i, sum(BRGOUT*if(KONVSAT>0,KONVSAT,1)) o
        from stock where TGL >= '{move_since}' and TGL <= now() group by KODE, date(TGL), SANDI"""):
        moves[r["KODE"]].append(r)

    sandi_label = {"01": "Pembelian", "02": "Penjualan harian", "06": "Penyesuaian masuk",
                   "07": "Penyesuaian keluar", "09": "Saldo awal", "11": "Keluar lain"}

    products, seen, negatives = [], set(), 0
    name_by_kode = {}
    for b in barang:
        kode = b["KODE"]
        t = totals.get(kode)
        active = int(num(b["ACTIVE"])) != 0
        recent = t and (t["last"] or "") >= since
        if not active and not recent:
            continue
        name = clean(b["NAMA"]) or kode
        key = name.lower()
        if key in seen:
            name = f"{name} ({kode})"
            key = name.lower()
        seen.add(key)
        name_by_kode[kode] = name
        base_unit = clean(b["SAT"]) or "PCS"
        conv2 = num(b["KONVSAT2"])
        purchase_unit = clean(b["SAT2"]) if conv2 > 0 and clean(b["SAT2"]) else base_unit
        conversion = conv2 if conv2 > 0 else 1
        pid = f"{code}-{safe_id(kode)}"

        history = []
        for h in beli.get(kode, []):
            k = num(h["KONVSAT"]) or 1
            price = num(h["HARGA"])
            history.append({
                "date": day(h["TGL"]), "source": "Nota",
                "invoice": f"{upper}-{safe_id(h['FAKTUR'])}", "supplier": sup_name(h["SUPPLIER"]),
                "quantity": num(h["QTY"]), "unit": clean(h["SAT"]) or base_unit,
                "unitPrice": price, "shipping": 0, "basePrice": r2(price / k), "acosysRecorded": True,
            })

        movements = []
        for i, m in enumerate(sorted(moves.get(kode, []), key=lambda m: m["d"], reverse=True)):
            qin, qout = num(m["i"]), num(m["o"])
            for typ, qty in (("masuk", qin), ("keluar", qout)):
                if qty <= 0:
                    continue
                ref = f"{upper}-{safe_id(m['faktur'])}" if m["SANDI"] == "01" else \
                    f"{sandi_label.get(m['SANDI'], 'Gerak stok')} ({int(num(m['n']))} transaksi)"
                movements.append({
                    "id": f"{pid}-{m['d']}-{m['SANDI']}-{typ}", "branch": branch, "productId": pid,
                    "date": m["d"], "type": typ, "quantity": qty, "unit": base_unit,
                    "baseQuantity": qty, "reference": ref, "simulated": False,
                })

        total_in = num(t["i"]) if t else 0
        total_out = num(t["o"]) if t else 0
        raw_stock = r2(total_in - total_out)
        stock = max(0, raw_stock)
        if raw_stock < 0:
            negatives += 1
        min_stock = max(num(b["MINQTY"]), num(b["REORDER"]))
        last = history[0] if history else None
        products.append({
            "id": pid, "branch": branch, "key": key, "name": name,
            "category": kel.get(b["KEL"], clean(b["KEL"]) or "Lainnya"),
            "baseUnit": base_unit, "purchaseUnit": purchase_unit, "conversion": conversion,
            "sellPrice": num(b["HARGAJUAL1"]), "sellPriceChange": None,
            "supplier": last["supplier"] if last else sup_name(b["SUPPLIER"]),
            "suppliers": sorted({h["supplier"] for h in history}) or [sup_name(b["SUPPLIER"])],
            "minStock": min_stock, "stock": stock,
            "status": "Habis" if stock <= 0 else ("Hampir habis" if stock <= min_stock else "Aman"),
            "totalIn": total_in, "totalOut": total_out,
            "lastPurchase": last, "latestCost": last, "history": history, "movements": movements,
            "simulated": False, **({"stockRaw": raw_stock} if raw_stock < 0 else {}),
        })

    # Nota pembelian + pembayaran (dalam jendela waktu).
    items = defaultdict(list)
    for d in query(db, f"""select d.FAKTUR, d.KODE, d.QTY, d.SAT, d.HARGA, d.DISC from detailbeli d
        join pembelian p on p.FAKTUR = d.FAKTUR where p.TGL >= '{since}' order by d.URUT"""):
        qty, price = num(d["QTY"]), num(d["HARGA"])
        items[d["FAKTUR"]].append({
            "productId": f"{code}-{safe_id(d['KODE'])}",
            "product": name_by_kode.get(d["KODE"], d["KODE"]),
            "quantity": qty, "unit": clean(d["SAT"]), "unitPrice": price,
            "total": round(qty * price - num(d["DISC"])),
        })
    invoices, payments = [], []
    for p in query(db, f"""select FAKTUR, TGL, TGLTEMPO, SUPPLIER, PEMBELIAN, DISC, PAJAK, LAIN, BAYAR, HUTANG
        from pembelian where TGL >= '{since}' and TGL <= now() order by TGL desc"""):
        inv_id = f"{upper}-{safe_id(p['FAKTUR'])}"
        total = round(num(p["PEMBELIAN"]) - num(p["DISC"]) + num(p["PAJAK"]) + num(p["LAIN"]))
        due = day(p["TGLTEMPO"]) if day(p["TGLTEMPO"]) >= day(p["TGL"]) else day(p["TGL"])
        invoices.append({
            "id": inv_id, "branch": branch, "number": p["FAKTUR"], "date": day(p["TGL"]), "dueDate": due,
            "supplier": sup_name(p["SUPPLIER"]), "acosysRecorded": True, "total": total,
            "items": items.get(p["FAKTUR"], []), "simulated": False,
        })
        paid = min(total, round(num(p["BAYAR"])))
        if paid > 0:
            payments.append({
                "id": f"PAY-{inv_id}", "branch": branch, "invoiceId": inv_id, "date": day(p["TGL"]),
                "amount": paid, "method": "Tunai", "proofName": "Tercatat di ACOSYS", "proofUrl": None,
                "acosysRecorded": True, "simulated": False,
            })

    # Pemasukan: total uang diterima dari penjualan per hari.
    income = []
    for r in query(db, f"""select date(TGL) d, count(*) n, sum(BAYAR) bayar from penjualan
        where TGL >= '{since}' and TGL <= now() group by date(TGL) order by d desc"""):
        income.append({
            "id": f"JUAL-{upper}-{r['d']}", "branch": branch, "date": r["d"],
            "customer": f"Penjualan toko ({int(num(r['n']))} nota)", "method": "Penjualan",
            "amount": round(num(r["bayar"])), "reference": f"ACOSYS {r['d']}",
            "accountId": f"{code}-cash", "simulated": False,
        })

    account = {"id": f"{code}-cash", "branch": branch, "name": "Kas tercatat ACOSYS",
               "openingBalance": 0, "simulated": False}
    future = int(query(db, "select count(*) n from penjualan where TGL > now()")[0]["n"])
    meta = {"database": cfg["source"], "asOf": as_of[:10], "since": since,
            "products": len(products), "negativeStock": negatives, "futureDated": future}
    return meta, products, invoices, payments, income, account


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.expanduser("~/Ghazy/ACOSYS-Data/snapshot/acosys-snapshot.json"))
    ap.add_argument("--window-days", type=int, default=365)
    ap.add_argument("--branches", default="Gading,Palur", help="cabang yang diekspor, dipisah koma")
    ap.add_argument("--db", action="append", default=[], help="Cabang=nama_database (ganti default)")
    ap.add_argument("--source", action="append", default=[], help="Cabang=label sumber data")
    args = ap.parse_args()

    wanted = [b.strip() for b in args.branches.split(",") if b.strip()]
    unknown = [b for b in wanted if b not in BRANCHES]
    if unknown or not wanted:
        raise SystemExit(f"Cabang tidak dikenal: {unknown or '(kosong)'}")
    for flag, key in ((args.db, "db"), (args.source, "source")):
        for item in flag:
            name, _, value = item.partition("=")
            if name not in BRANCHES or not value:
                raise SystemExit(f"Format salah: {item!r} (contoh Gading=nilai)")
            BRANCHES[name][key] = value

    snap = {"meta": {"source": "acosys", "exportedAt": datetime.now().isoformat(timespec="seconds"),
                     "windowDays": args.window_days, "branches": {}},
            "invoices": [], "payments": [], "income": [], "accounts": [], "products": []}
    for branch in wanted:
        cfg = BRANCHES[branch]
        meta, products, invoices, payments, income, account = export_branch(branch, cfg, args.window_days)
        snap["meta"]["branches"][branch] = meta
        snap["products"] += products
        snap["invoices"] += invoices
        snap["payments"] += payments
        snap["income"] += income
        snap["accounts"].append(account)
        print(f"{branch}: per {meta['asOf']}, {len(products)} barang ({meta['negativeStock']} stok negatif), "
              f"{len(invoices)} nota beli, {len(income)} hari penjualan")
    snap["meta"]["asOf"] = max(m["asOf"] for m in snap["meta"]["branches"].values())
    snap["meta"]["generatedFor"] = snap["meta"]["asOf"]

    os.makedirs(os.path.dirname(args.out), mode=0o700, exist_ok=True)
    old = os.umask(0o077)
    try:
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(snap, fh, ensure_ascii=False, separators=(",", ":"))
    finally:
        os.umask(old)
    print(f"Tersimpan: {args.out} ({os.path.getsize(args.out) // 1024} KB)")


if __name__ == "__main__":
    main()
