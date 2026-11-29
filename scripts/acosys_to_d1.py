#!/usr/bin/env python3
"""
Ubah snapshot ACOSYS (JSON dari acosys_snapshot.py) menjadi file SQL untuk D1.

Tabel acosys_* untuk cabang di snapshot dikosongkan lalu diisi ulang. Tabel app_*
(catatan baru dari aplikasi) tidak disentuh. File SQL ditulis di luar repo
karena berisi data asli.

Pakai:
  python3 -I scripts/acosys_to_d1.py
  npx wrangler d1 execute toko-santri --remote --file ~/Ghazy/ACOSYS-Data/snapshot/d1_import.sql
"""
import argparse
import json
import os

DEFAULT_DIR = os.path.expanduser("~/Ghazy/ACOSYS-Data/snapshot")
MAX_STATEMENT = 90_000  # batas D1 ±100 KB per statement


def q(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--snapshot", default=os.path.join(DEFAULT_DIR, "acosys-snapshot.json"))
    ap.add_argument("--out", default=os.path.join(DEFAULT_DIR, "d1_import.sql"))
    args = ap.parse_args()
    with open(args.snapshot, encoding="utf-8") as fh:
        snap = json.load(fh)
    meta = snap["meta"]
    assert meta.get("source") == "acosys", "bukan snapshot ACOSYS"

    # Ganti HANYA cabang yang ada di snapshot ini (sinkron per toko: bila malam
    # ini hanya Gading yang terkirim, data Palur tetap utuh). app_record tidak disentuh.
    branches = list(meta["branches"].keys())
    assert branches and all(b in ("Gading", "Palur") for b in branches), f"cabang tidak sah: {branches}"
    in_list = ", ".join(q(b) for b in branches)
    out = []
    for table in ("acosys_snapshot", "acosys_product", "acosys_invoice", "acosys_payment",
                  "acosys_income", "acosys_account"):
        out.append(f"DELETE FROM {table} WHERE branch IN ({in_list});")

    for branch, m in meta["branches"].items():
        out.append(
            "INSERT INTO acosys_snapshot (branch, as_of, since, exported_at, source_db, products, negative_stock, future_dated) "
            f"VALUES ({q(branch)}, {q(m['asOf'])}, {q(m['since'])}, {q(meta['exportedAt'])}, {q(m['database'])}, "
            f"{m['products']}, {m['negativeStock']}, {m['futureDated']});")

    def product_stmt(p, detail):
        return (
            "INSERT INTO acosys_product (id, branch, key, name, category, base_unit, sell_price, min_stock, stock, stock_raw, supplier, detail_json) "
            f"VALUES ({q(p['id'])}, {q(p['branch'])}, {q(p['key'])}, {q(p['name'])}, {q(p['category'])}, {q(p['baseUnit'])}, "
            f"{q(p['sellPrice'])}, {q(p['minStock'])}, {q(p['stock'])}, {q(p.get('stockRaw'))}, {q(p['supplier'])}, {q(dumps(detail))});")

    for p in snap["products"]:
        detail = dict(p)
        stmt = product_stmt(p, detail)
        while len(stmt.encode()) > MAX_STATEMENT and detail["movements"]:
            detail["movements"] = detail["movements"][: len(detail["movements"]) // 2]
            stmt = product_stmt(p, detail)
        assert len(stmt.encode()) <= MAX_STATEMENT, f"produk terlalu besar: {p['id']}"
        out.append(stmt)

    for i in snap["invoices"]:
        out.append(
            "INSERT INTO acosys_invoice (id, branch, number, date, due_date, supplier, total, items_json) "
            f"VALUES ({q(i['id'])}, {q(i['branch'])}, {q(i['number'])}, {q(i['date'])}, {q(i['dueDate'])}, "
            f"{q(i['supplier'])}, {q(int(i['total']))}, {q(dumps(i['items']))});")
    for p in snap["payments"]:
        out.append(
            "INSERT INTO acosys_payment (id, branch, invoice_id, date, amount, method) "
            f"VALUES ({q(p['id'])}, {q(p['branch'])}, {q(p['invoiceId'])}, {q(p['date'])}, {q(int(p['amount']))}, {q(p['method'])});")
    for r in snap["income"]:
        out.append(
            "INSERT INTO acosys_income (id, branch, date, customer, method, amount, reference, account_id) "
            f"VALUES ({q(r['id'])}, {q(r['branch'])}, {q(r['date'])}, {q(r['customer'])}, {q(r['method'])}, "
            f"{q(int(r['amount']))}, {q(r['reference'])}, {q(r['accountId'])});")
    for a in snap["accounts"]:
        out.append(
            "INSERT INTO acosys_account (id, branch, name, opening_balance) "
            f"VALUES ({q(a['id'])}, {q(a['branch'])}, {q(a['name'])}, {q(int(a['openingBalance']))});")

    old = os.umask(0o077)
    try:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write("\n".join(out) + "\n")
    finally:
        os.umask(old)
    print(f"{len(out)} statement → {args.out} ({os.path.getsize(args.out) // 1024} KB)")


if __name__ == "__main__":
    main()
