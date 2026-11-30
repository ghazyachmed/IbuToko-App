# Sinkron ACOSYS → Cloud

**Status 30 Nov 2026:**
- **Cara utama sekarang: manual dari Lenovo** lewat halaman *Kirim Data
  ACOSYS* di Chrome → panduan [kirim-dari-lenovo.md](kirim-dari-lenovo.md).
  Sudah dijalankan sungguhan dari Chrome Lenovo (30 Nov 2026): kedua toko
  terkirim dan diolah, hasil identik. Secret GitHub (langkah 4 di bawah)
  belum dipasang, jadi kiriman masih diolah dari Mac.
- **Otomatis penuh dari PC kasir** (agen terjadwal, dokumen ini): sisi cloud
  dan agen sudah jadi, tetapi **belum dipasang** karena belum ada akses ke PC
  kasir Gading/Palur. Bisa dinyalakan kapan saja akses itu ada.

Keduanya memakai pengolah yang sama (`scripts/sync_from_inbox.py`, GitHub
Actions 22.00/07.00 WIB) dan aturan yang sama: per toko, hanya 7 tabel, data
tidak pernah mundur, catatan chatbot tidak tersentuh.

## 1. Kendala yang dipecahkan rancangan ini

| Hambatan | Detail |
|---|---|
| Sumber data ada di 2 PC kasir | Transaksi harian dicatat di PC kasir tiap toko (dikonfirmasi pemilik); database di Lenovo hanya salinan (berubah terakhir 23–29 Okt 2026). Agen dipasang di kedua PC kasir. |
| PC toko offline & tua | ACOSYS = MySQL 4.1 (di Lenovo: Windows 7; PC kasir dicek saat pemasangan). Tidak boleh dibuka ke internet; hanya boleh **mengirim keluar**. |
| Perlu mengubah PC toko | Butuh user MySQL khusus-baca + tugas terjadwal. Ini perubahan sistem produksi → wajib izin pemilik. |
| Batas CPU Worker gratis (10 ms) | Mengolah ±30 MB data mentah tidak bisa di Worker gratis; perlu tempat olah lain. |

Catatan dari app (WA Ibu, pembayaran, harga jual) **sudah** langsung ke cloud
(D1 `app_record`) dan tidak bergantung pada sinkron ini.

## 2. Rancangan yang direkomendasikan

```mermaid
flowchart LR
  subgraph TOKO["PC kasir (Windows, offline)"]
    AC[("ACOSYS<br/>MySQL 4.1")]
    JOB["Tugas terjadwal 21.00<br/>user MySQL khusus-baca<br/>ekspor 365 hari terakhir (TSV)"]
  end
  W["Worker /api/sync/upload<br/>kunci SYNC_KEY (hanya-unggah)"]
  IN[("D1 sync_inbox<br/>potongan mentah")]
  GH["GitHub Actions 21.30<br/>MySQL 5.5 + skrip yang sama<br/>acosys_snapshot.py → acosys_to_d1.py"]
  D1[("D1 acosys_*<br/>diganti utuh")]
  APP["App Ibu<br/>data per malam tadi"]

  AC --> JOB -->|HTTPS keluar| W --> IN
  GH -->|ambil| IN
  GH -->|wrangler d1 execute| D1 --> APP
```

1. **Di PC kasir** (sekali pasang, ±15 menit lewat TeamViewer):
   - Buat user MySQL `sync_ro` dengan hak `SELECT` hanya pada tabel yang
     dibutuhkan (tidak termasuk `pengguna`, `wewenang`, `customer`).
   - Tugas terjadwal Windows tiap malam setelah toko tutup: `mysql.exe`
     bawaan ACOSYS mengekspor baris 365 hari terakhir ke TSV, lalu dikirim
     keluar lewat HTTPS dengan kunci `SYNC_KEY` (hanya boleh mengunggah,
     tidak bisa membaca data apa pun).
   - Tidak membuka port, tidak mengubah ACOSYS, tidak menyentuh transaksi.
2. **Worker** menerima unggahan apa adanya (tanpa diolah, hemat CPU) ke tabel
   `sync_inbox`, dengan batas ukuran, batas laju, dan kuota harian.
3. **GitHub Actions** (gratis; ±3 menit/hari dari jatah 2.000 menit/bulan):
   menyalakan MySQL 5.5 sementara, menjalankan skrip yang sama persis dengan
   yang sudah teruji sekarang, lalu mengganti tabel `acosys_*` di D1. Catatan
   app (`app_record`) tidak disentuh. Bila gagal, data lama tetap tampil dan
   ada email gagal dari GitHub.
4. **App** menampilkan "Data ACOSYS per <tanggal>" yang berganti tiap pagi.

Biaya: Rp 0. Tulis D1 ±3.000 baris/malam (batas 100.000/hari).

## 3. Yang dibutuhkan untuk menyalakan

| # | Langkah | Siapa |
|---|---|---|
| 1 | Akses TeamViewer ke **PC kasir Gading** dan **PC kasir Palur** (saat toko tutup) | Pemilik |
| 2 | **Izin** membuat user MySQL khusus-baca `sync_ro` + tugas terjadwal di kedua PC ([agent/windows/PASANG.md](../agent/windows/PASANG.md)); sandi admin MySQL diketik pemilik sendiri | Pemilik |
| 3 | `SYNC_KEY` (kunci agen, hanya-unggah): `openssl rand -base64 36 \| npx wrangler secret put SYNC_KEY --name ibutoko-app`, lalu dimasukkan ke agen lewat `setup-secrets.ps1` | Pemilik / dengan izin |
| 4 | API token Cloudflare (izin **D1 Edit** saja) → secret GitHub `CLOUDFLARE_API_TOKEN`; ID akun → `CLOUDFLARE_ACCOUNT_ID` | Pemilik (dashboard Cloudflare + GitHub) |

Sebelum langkah 4 selesai, workflow terjadwal hanya memberi peringatan (tanpa
email gagal tiap malam).

## 4. Alternatif yang ditolak

| Alternatif | Alasan ditolak |
|---|---|
| Worker membaca MySQL toko langsung | Harus membuka MySQL 4.1 ke internet |
| Google Drive desktop di PC toko | Tidak mendukung Windows 7 lagi |
| Jadwal di Mac | Bergantung Mac menyala; bukan cloud |
| Olah data di Worker | Batas CPU 10 ms (Free) tidak cukup untuk ±30 MB |

## 5. Yang sudah dibangun dan bukti uji

| Bagian | Berkas | Bukti |
|---|---|---|
| Tabel inbox | `migrations/0004_sync_inbox.sql` | Sudah di D1 produksi (kosong) |
| Endpoint unggah | `POST /api/sync/upload` (`worker/routes.ts`) | 12 tes: kunci salah/kunci pemilik → 401, cabang palsu, `../../etc`, bukan base64 → 422, kebesaran → 413, situs lain → 403. Tanpa `SYNC_KEY` → 503 |
| Agen PC kasir | `agent/windows/` (PowerShell 2.0) | Dijalankan sungguhan (PowerShell 7 di Docker): dump 13,9 MB → gzip 1,5 MB → 3 potongan terkirim; kunci salah berhenti tanpa mengulang. Tes statis menjaga kompatibilitas Windows 7 |
| Pengolah | `scripts/sync_from_inbox.py` | Lokal: Gading dikosongkan → sinkron → 738 barang, **identik 100%** dengan acuan; Palur tetap utuh |
| Keamanan pengolah | idem | Checksum rusak dan dump berisi tabel `pengguna` **ditolak**, data lama utuh, tidak diulang tiap malam |
| Data tidak mundur | idem | Dua unggahan (lama lalu baru): yang baru dipakai, yang lama ditandai terlewati |
| Jadwal | `.github/workflows/acosys-sync.yml` | 22.00 + 07.00 WIB; MySQL 5.5 sama dengan uji lokal; log tanpa data (repo publik) |

Belum teruji: agen di **Windows 7 sungguhan** (PowerShell 2.0 / .NET 3.5,
terutama TLS 1.2 ke Cloudflare). `PASANG.md` langkah 1 dan 5 memeriksanya
dengan `-DryRun` sebelum mengirim.

Catatan: GitHub menonaktifkan jadwal workflow di repo publik setelah 60 hari
tanpa aktivitas; push apa pun ke repo menyalakannya lagi.
