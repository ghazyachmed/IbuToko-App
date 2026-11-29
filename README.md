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

Push ke `main` → Workers Builds menjalankan `pnpm run build` lalu `wrangler deploy`
sesuai `wrangler.toml`:

- `dist/` dilayani sebagai Workers Assets (mode SPA, `public/_headers` berlaku).
- Hanya `/api/*` yang menjalankan `worker/index.ts` (login + data dari D1).
- Domain: `ibu.urbacorp.biz.id`, `mvp-ibu.urbacorp.biz.id`.

### Database (Cloudflare D1 `toko-santri`)

- Skema: `migrations/` → `npx wrangler d1 migrations apply toko-santri --remote`.
- Tabel `acosys_*` = salinan read-only data ACOSYS; `app_record` = catatan baru app.
- Sinkron data ACOSYS (dari restore Docker lokal, lihat `docs/acosys-temuan.md`):

```bash
python3 -I scripts/acosys_snapshot.py
python3 -I scripts/acosys_to_d1.py
npx wrangler d1 execute toko-santri --remote --file ~/Ghazy/ACOSYS-Data/snapshot/d1_import.sql
```

### Login pemilik

Secret Worker (tidak pernah di repo):

- `SESSION_SECRET` – acak, menandatangani cookie sesi (sudah di-set).
- `APP_PASSWORD` – kata sandi pemilik, di-set sendiri oleh pemilik:
  `npx wrangler secret put APP_PASSWORD --name ibutoko-app`

Tanpa `APP_PASSWORD`, semua `/api` data menolak akses dan app tetap simulasi.
Pengunjung yang belum masuk selalu melihat data simulasi.

Catatan:

- Service worker hanya meng-cache file statis publik; `/api/*` tidak pernah di-cache.
- Data ACOSYS tidak disimpan di HP (tidak di localStorage).
- Lokal: `pnpm dev` (snapshot lokal) atau `pnpm build && npx wrangler dev`
  (Worker + D1 lokal, secret uji di `.dev.vars`).
