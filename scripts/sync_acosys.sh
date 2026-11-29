#!/usr/bin/env bash
# Sinkron ulang data ACOSYS → Cloudflare D1 (tabel acosys_* diganti utuh).
#
# Sebelumnya: salin folder database TERBARU (bukan folder aktif yang sedang dipakai
# kasir, atau saat toko tutup) dari Lenovo ke Mac, mis. lewat TeamViewer File
# Transfer, ke ~/Ghazy/ACOSYS-Data/raw_YYYYMMDD/.
#
# Pakai:
#   scripts/sync_acosys.sh --gading <folder_gading> --palur <folder_palur> [--local]
#
# Catatan app (app_record: WA, pembayaran, harga) TIDAK disentuh.
# Biaya D1 per sinkron: ±3.000 baris ditulis (batas gratis 100.000/hari).
set -euo pipefail

GADING="" PALUR="" TARGET="--remote"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --gading) GADING="$2"; shift 2 ;;
    --palur) PALUR="$2"; shift 2 ;;
    --local) TARGET="--local"; shift ;;
    *) echo "Argumen tidak dikenal: $1" >&2; exit 2 ;;
  esac
done
[[ -d "$GADING" && -d "$PALUR" ]] || { echo "Isi --gading dan --palur dengan folder yang ada." >&2; exit 2; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$HOME/Ghazy/ACOSYS-Data/restore_work"
mkdir -p "$WORK"; chmod 700 "$HOME/Ghazy/ACOSYS-Data"

echo "1/5 Siapkan MySQL 5.5 terisolasi (tanpa jaringan)…"
if ! docker inspect acosys-restore >/dev/null 2>&1; then
  docker run -d --name acosys-restore --platform linux/amd64 --network none -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:5.5 >/dev/null
fi
docker start acosys-restore >/dev/null
for _ in $(seq 1 60); do docker exec acosys-restore mysqladmin ping --silent >/dev/null 2>&1 && break; sleep 2; done

echo "2/5 Muat salinan kerja (folder asli tidak diubah)…"
for pair in "acosys_gading:$GADING" "acosys_palur:$PALUR"; do
  db="${pair%%:*}" src="${pair#*:}"
  rm -rf "${WORK:?}/$db"; cp -Rp "$src" "$WORK/$db"
  docker exec acosys-restore rm -rf "/var/lib/mysql/$db"
  docker cp "$WORK/$db" "acosys-restore:/var/lib/mysql/$db"
done
docker exec -u 0 acosys-restore chown -R mysql:mysql /var/lib/mysql/acosys_gading /var/lib/mysql/acosys_palur
docker exec acosys-restore mysql -e "FLUSH TABLES"
docker exec acosys-restore mysqlcheck --repair --silent --databases acosys_gading acosys_palur

echo "3/5 Buat snapshot JSON…"
python3 -I "$ROOT/scripts/acosys_snapshot.py"

echo "4/5 Buat SQL untuk D1…"
python3 -I "$ROOT/scripts/acosys_to_d1.py"

echo "5/5 Kirim ke D1 ($TARGET)…"
(cd "$ROOT" && npx --yes wrangler@4 d1 execute toko-santri "$TARGET" --yes \
  --file "$HOME/Ghazy/ACOSYS-Data/snapshot/d1_import.sql" >/dev/null)
(cd "$ROOT" && npx --yes wrangler@4 d1 execute toko-santri "$TARGET" \
  --command "SELECT branch, as_of, products, negative_stock FROM acosys_snapshot")
echo "Selesai. App memuat data baru paling lambat 5 menit (cache Worker)."
