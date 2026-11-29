#!/usr/bin/env python3
"""
Olah unggahan agen PC kasir (D1 sync_inbox) → tabel acosys_* di D1.

Dijalankan GitHub Actions tiap malam (.github/workflows/acosys-sync.yml), atau
manual untuk uji (--local = D1 lokal wrangler dev).

Langkah per cabang (Gading/Palur masing-masing, terpisah):
  1. ambil batch LENGKAP terbaru yang belum diolah (semua potongan ada)
  2. gabung potongan base64 → cek SHA-256 → gunzip → dump SQL (mysqldump)
  3. muat ke database MySQL sementara (sync_gading / sync_palur)
  4. scripts/acosys_snapshot.py + scripts/acosys_to_d1.py (skrip yang sama
     dengan sinkron manual) → ganti HANYA cabang itu di D1
  5. tandai batch selesai + semua unggahan lebih lama cabang itu (agar data
     tidak pernah mundur); hapus isi inbox yang sudah > 14 hari

Bila satu cabang gagal (dump rusak, checksum beda), cabang lain tetap jalan
dan data lama cabang itu tetap tampil di app. Keluar dengan kode 1 agar
GitHub mengirim email gagal.

Env: ACOSYS_MYSQL = perintah klien MySQL (mis. "mysql -h 127.0.0.1 -uroot");
     kosong = Docker lokal `acosys-restore`.
"""
import argparse
import base64
import gzip
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile

sys.stdout.reconfigure(line_buffering=True)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_NAME = {"Gading": "sync_gading", "Palur": "sync_palur"}
# Hanya tabel ini yang boleh dimuat dari dump (sama dengan yang dibaca snapshot).
ALLOWED_TABLES = {"barang", "jenisbarang", "supplier", "stock", "pembelian", "detailbeli", "penjualan"}


def wrangler(args, target):
    cmd = ["npx", "--yes", "wrangler@4", "d1", "execute", "toko-santri", target, *args]
    out = subprocess.run(cmd, cwd=ROOT, check=True, capture_output=True, text=True).stdout
    return out


def d1_query(sql, target):
    out = wrangler(["--json", "--command", sql], target)
    return json.loads(out[out.index("["):])[0]["results"]


def mysql(args, stdin=None):
    custom = os.environ.get("ACOSYS_MYSQL")
    base = shlex.split(custom) if custom else ["docker", "exec", "-i", "acosys-restore", "mysql"]
    return subprocess.run([*base, *args], input=stdin, check=True, capture_output=True)


def run_quiet(cmd):
    """Jalankan tanpa mencetak isi; bila gagal, tampilkan hanya jenis kesalahannya."""
    done = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    if done.returncode != 0:
        last = (done.stderr.strip().splitlines() or ["(tanpa pesan)"])[-1]
        raise RuntimeError(f"{os.path.basename(cmd[2])} gagal: {last[:200]}")


def latest_complete_batches(target):
    rows = d1_query(
        "SELECT batch_id, branch, parts, sha256, count(*) AS got, max(created_at) AS last "
        "FROM sync_inbox WHERE processed_at IS NULL GROUP BY batch_id, branch, parts, sha256 "
        "ORDER BY last DESC",
        target,
    )
    chosen = {}
    for row in rows:
        if row["got"] == row["parts"] and row["branch"] not in chosen:
            chosen[row["branch"]] = row
    return chosen


def fetch_payload(batch, target):
    safe = re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{7,63}", batch["batch_id"])
    if not safe:
        raise ValueError("id batch tidak sah")
    rows = d1_query(f"SELECT part, data FROM sync_inbox WHERE batch_id = '{batch['batch_id']}' ORDER BY part", target)
    if [r["part"] for r in rows] != list(range(batch["parts"])):
        raise ValueError("potongan tidak lengkap/berurutan")
    raw = base64.b64decode("".join(r["data"] for r in rows), validate=True)
    if hashlib.sha256(raw).hexdigest() != batch["sha256"]:
        raise ValueError("checksum SHA-256 tidak cocok (unggahan rusak)")
    return gzip.decompress(raw)


def check_dump(sql_bytes):
    """Tolak dump yang menyentuh tabel di luar daftar (mis. pengguna/customer)."""
    text = sql_bytes.decode("latin-1")
    tables = set(re.findall(r"(?:CREATE TABLE|INSERT INTO)\s+`?(\w+)`?", text, re.I))
    extra = {t.lower() for t in tables} - ALLOWED_TABLES
    if extra:
        raise ValueError(f"dump berisi tabel yang tidak diizinkan: {sorted(extra)}")
    if "penjualan" not in {t.lower() for t in tables}:
        raise ValueError("dump tidak berisi tabel penjualan")
    # MySQL 4.1 menulis TYPE=MyISAM; MySQL 5.5 memakai ENGINE=.
    return re.sub(r"\bTYPE\s*=\s*(MyISAM|InnoDB|HEAP)", r"ENGINE=\1", text).encode("latin-1")


def load_into_mysql(branch, sql_bytes):
    db = DB_NAME[branch]
    mysql(["-e", f"DROP DATABASE IF EXISTS {db}; CREATE DATABASE {db} DEFAULT CHARACTER SET latin1"])
    mysql(["--default-character-set=latin1", db], stdin=sql_bytes)


def process(branch, batch, target, workdir):
    assert branch in DB_NAME, "cabang tidak sah"
    print(f"[{branch}] memproses unggahan ({batch['parts']} potongan)")
    load_into_mysql(branch, check_dump(fetch_payload(batch, target)))
    snap = os.path.join(workdir, f"snap-{branch}.json")
    sql = os.path.join(workdir, f"d1-{branch}.sql")
    source = f"Agen PC kasir {branch} ({batch['batch_id']})"
    # Senyap: repo publik → log GitHub Actions publik. Jangan cetak angka/nama data.
    run_quiet([sys.executable, "-I", "scripts/acosys_snapshot.py", "--branches", branch,
               "--db", f"{branch}={DB_NAME[branch]}", "--source", f"{branch}={source}", "--out", snap])
    run_quiet([sys.executable, "-I", "scripts/acosys_to_d1.py", "--snapshot", snap, "--out", sql])
    wrangler(["--yes", "--file", sql], target)
    # Tandai batch ini DAN semua unggahan lebih lama cabang ini (terlewati), agar
    # malam berikutnya tidak memproses unggahan lama dan membuat data mundur.
    wrangler(["--command",
              f"UPDATE sync_inbox SET processed_at = datetime('now') WHERE processed_at IS NULL AND branch = '{branch}' "
              f"AND created_at <= (SELECT max(created_at) FROM sync_inbox WHERE batch_id = '{batch['batch_id']}')"], target)
    print(f"[{branch}] selesai → D1 diperbarui")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--local", action="store_true", help="pakai D1 lokal (wrangler dev), bukan produksi")
    args = ap.parse_args()
    target = "--local" if args.local else "--remote"

    batches = latest_complete_batches(target)
    if not batches:
        print("Tidak ada unggahan baru yang lengkap. Data lama tetap dipakai.")
        return 0
    failed = []
    with tempfile.TemporaryDirectory(prefix="acosys-sync-") as workdir:
        os.chmod(workdir, 0o700)
        for branch in ("Gading", "Palur"):
            if branch not in batches:
                print(f"[{branch}] tidak ada unggahan baru")
                continue
            try:
                process(branch, batches[branch], target, workdir)
            except subprocess.CalledProcessError as error:  # cabang lain tetap diproses
                failed.append(branch)
                print(f"[{branch}] GAGAL: perintah {os.path.basename(str(error.cmd[0]))} keluar {error.returncode}", file=sys.stderr)
            except ValueError as error:
                # Rusak permanen (checksum, tabel terlarang): tandai agar tidak diulang tiap malam.
                failed.append(branch)
                print(f"[{branch}] GAGAL (unggahan ditolak): {str(error)[:200]}", file=sys.stderr)
                wrangler(["--command", f"UPDATE sync_inbox SET processed_at = datetime('now') WHERE batch_id = '{batches[branch]['batch_id']}'"], target)
            except Exception as error:  # sementara (jaringan/D1): dicoba lagi di jadwal berikutnya
                failed.append(branch)
                print(f"[{branch}] GAGAL (dicoba lagi nanti): {str(error)[:200]}", file=sys.stderr)
    wrangler(["--command", "DELETE FROM sync_inbox WHERE created_at < datetime('now', '-14 day')"], target)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
