#!/usr/bin/env bash
# Buat (atau ganti) link masuk sekali ketuk untuk pemilik — tanpa sandi.
# Link lama otomatis tidak berlaku, dan HP yang masuk dengan link lama keluar.
# Link ditulis ke file privat di luar repo; kirim ke WA Ibu dari sana.
set -euo pipefail
DOMAIN="${1:-https://ibu.urbacorp.biz.id}"
OUT="$HOME/Ghazy/ACOSYS-Data/LINK_MASUK_IBU.txt"
KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
cd "$(dirname "$0")/.."
printf '%s' "$KEY" | npx --yes wrangler@4 secret put ACCESS_KEY --name ibutoko-app >/dev/null
umask 077
printf '%s/api/enter?k=%s\n' "$DOMAIN" "$KEY" > "$OUT"
echo "Link baru tersimpan di: $OUT"
echo "Buka file itu, salin link-nya, kirim ke WA Ibu. Jangan diteruskan ke orang lain."
