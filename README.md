# Toko Santri

PWA pencatatan toko **Gading** dan **Palur**: Buku Besar (nota supplier), Buku Uang,
dan Tanya & Catat (tanya + catat harga baru). Pengunjung umum melihat
**data simulasi**; pemilik yang masuk melihat salinan data ACOSYS dari D1; nama, kategori, satuan, dan harga jual eceran barang mengacu ke
katalog Toko Santri Nonongan (bukan cabang Gading/Palur).

Kebutuhan produk, aturan bisnis, dan rencana database + AI chatbot ada di
**[docs/PRD.md](docs/PRD.md)**.

## Menjalankan lokal

```bash
pnpm install
pnpm dev
```

Cek dan build produksi:

```bash
pnpm run typecheck
pnpm run build
pnpm preview
```

## Deploy (Cloudflare Worker `ibutoko-app`)

Push ke `main` → Workers Builds (sudah terhubung ke GitHub) menjalankan `npx wrangler deploy`;
`[build] command` di `wrangler.toml` menjalankan `npm run build` (typecheck + tes + build +
prerender) dulu. Live ±1 menit setelah push; tes gagal = tidak ter-deploy. Migrasi D1 baru
tetap dijalankan sekali secara manual: `npx wrangler d1 migrations apply toko-santri --remote`.

- `dist/` dilayani sebagai Workers Assets (mode SPA, `public/_headers` berlaku).
- Hanya `/api/*` yang menjalankan `worker/index.ts` (login + data dari D1).
- Domain: `ibu.urbacorp.biz.id` (`mvp-ibu.urbacorp.biz.id` terdaftar tapi belum punya DNS).

### Database (Cloudflare D1 `toko-santri`)

- Skema: `migrations/` → `npx wrangler d1 migrations apply toko-santri --remote`.
- Tabel `acosys_*` = salinan read-only data ACOSYS; `app_record` = catatan baru app.
- Sinkron data ACOSYS (dari restore Docker lokal, lihat `docs/acosys-temuan.md`):

```bash
python3 -I scripts/acosys_snapshot.py
python3 -I scripts/acosys_to_d1.py
npx wrangler d1 execute toko-santri --remote --file ~/Ghazy/ACOSYS-Data/snapshot/d1_import.sql
```

### Pembaruan data

| Sumber | Masuk ke | Cara |
|---|---|---|
| ACOSYS (Gading & Palur) | tabel `acosys_*` (diganti per cabang) | **utama**: Chrome di Lenovo → `/kirim-acosys` (pilih folder salinan → Kirim), diolah GitHub Actions 22.00 WIB — `docs/kirim-dari-lenovo.md`; **otomatis** (bila ada akses PC kasir): `agent/windows/`; **dari Mac**: `scripts/sync_acosys.sh` |
| Catatan Ibu dari WA, pembayaran, harga jual (tidak ada di ACOSYS) | tabel `app_record` | dicatat di app (Tanya & Catat / Sudah Bayar) setelah masuk; divalidasi Worker |

Sinkron ACOSYS tidak pernah menghapus `app_record`, dan hanya mengganti cabang yang
dikirim. Sinkron otomatis tiap malam (agen PC kasir → `/api/sync/upload` → GitHub Actions
→ D1): `docs/sinkron-otomatis.md`, pemasangan agen: `agent/windows/PASANG.md`.

### Pembatas Free Tier (`worker/limits.ts`, `wrangler.toml`)

| Batas Cloudflare gratis | Pengaman di app |
|---|---|
| Workers 100.000 request/hari | File statis tidak lewat Worker; `/api` dibatasi 60/menit per IP, login 5/menit per IP |
| CPU 10 ms/request | `/api/data` disusun sebagai teks (tanpa parse) + cache memori 5 menit |
| D1 5 juta baris dibaca/hari | Muat data penuh maks 1.200/hari (±3.000 baris/muat), daftar catatan maks 3.000/hari |
| D1 100.000 baris ditulis/hari | Catatan baru maks 2.000/hari, body maks 8 KB; sinkron ACOSYS ±3.000 baris |
| D1 5 GB | Data sekarang ±4 MB |
| Workers AI 10.000 neuron/hari | AI hanya dipanggil bila aturan tidak paham; maks 250 terjemahan/hari (±30–40 neuron) |

Kuota harian dihitung di tabel `api_usage` dan reset 00:00 UTC (07.00 WIB). Bila
habis, API menjawab 429 dengan pesan singkat. Paket gratis tidak pernah ditagih:
bila batas Cloudflare terlewati, permintaan ditolak, bukan dibebankan biaya.

### Tanya & Catat + AI

Urutan menjawab: **aturan → cache → AI**. Bila aturan tidak paham kalimatnya,
app mengirim *hanya teks percakapan* ke `/api/ask` (Workers AI, Llama 3.3 70B).
AI mengisi formulir (maksud, barang, supplier, harga, satuan, periode) lalu app
mengubahnya menjadi kalimat baku untuk aturan. Angka selalu dihitung dari data;
pencatatan tetap lewat kartu konfirmasi + tombol Simpan dan validasi Worker.

### Masuk pemilik (tanpa sandi: link sekali ketuk)

`scripts/make_access_link.sh` membuat link rahasia `…/api/enter?k=…` (kunci acak,
disimpan sebagai secret `ACCESS_KEY`) dan menulisnya ke
`~/Ghazy/ACOSYS-Data/LINK_MASUK_IBU.txt`. Ibu cukup mengetuk link itu sekali di
HP → masuk 1 tahun. Menjalankan skrip lagi = link baru; link lama dan semua
HP yang masuk dengan link lama otomatis keluar. Untuk app di Layar Utama iPhone
(login terpisah dari Safari): buka app → Pilih Toko → "Pemilik? Masuk dengan link
 dari WA" → tempel link (POST `/api/enter`). Situs juga `noindex`
(meta, header `X-Robots-Tag`, `robots.txt`) dan `Referrer-Policy: no-referrer`.

### Login pemilik (opsional, dengan sandi)

Secret Worker (tidak pernah di repo):

- `SESSION_SECRET` – acak, menandatangani cookie sesi (sudah di-set).
- `APP_PASSWORD` – kata sandi pemilik, di-set sendiri oleh pemilik:
  `npx wrangler secret put APP_PASSWORD --name ibutoko-app`

Tanpa `ACCESS_KEY` maupun `APP_PASSWORD`, semua `/api` data menolak akses dan app tetap simulasi.
Pengunjung yang belum masuk selalu melihat data simulasi.

Catatan:

- Service worker hanya meng-cache file statis publik; `/api/*` tidak pernah di-cache.
- Data ACOSYS tidak disimpan di HP (tidak di localStorage).
- Lokal: `pnpm dev` (snapshot lokal) atau `pnpm build && npx wrangler dev`
  (Worker + D1 lokal, secret uji di `.dev.vars`).
