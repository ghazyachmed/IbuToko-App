# Memperbarui data ACOSYS dari Lenovo (manual)

Cara utama memperbarui data asli di app: **dari Chrome di Lenovo**, kapan saja
salinan database terbaru dari toko sudah ada di Lenovo. Tidak memasang
software, tidak menyimpan kunci di Lenovo, tidak butuh Mac.

```text
PC kasir toko ──(salin folder, seperti biasa)──▶ Lenovo E:\data_acosys
Lenovo Chrome ──"Kirim Data ACOSYS"──▶ cloud (inbox)
diolah (GitHub 22.00 WIB bila secret terpasang, atau dari Mac) ──▶ app Ibu diperbarui
```

## Sekali saja (persiapan)

1. **Masuk di Chrome Lenovo dengan kata sandi.** Buka
   `ibu.urbacorp.biz.id/masuk` → ketik kata sandi → Masuk. Sesi berlaku 30 hari
   di Chrome itu. (Kata sandi dipasang sekali oleh pemilik:
   `npx wrangler secret put APP_PASSWORD --name ibutoko-app`, minimal 8 huruf;
   lebih pendek = diabaikan server.) Link masuk dari WA sudah dimatikan (30 Nov 2026).
2. **Pengolah otomatis di GitHub** (agar kiriman diolah sendiri tiap malam):
   - Cloudflare → *My Profile → API Tokens → Create Token* → izin
     **Account · D1 · Edit** saja → salin token.
   - GitHub repo → *Settings → Secrets and variables → Actions*:
     `CLOUDFLARE_API_TOKEN` = token tadi, `CLOUDFLARE_ACCOUNT_ID` = ID akun
     Cloudflare (terlihat di dashboard Workers).

   Tanpa langkah 2, kiriman tetap aman menunggu di cloud dan bisa diolah dari
   Mac: `docker start acosys-restore && python3 -I scripts/sync_from_inbox.py`.

## Setiap kali memperbarui

1. Pastikan salinan folder database terbaru dari toko sudah ada di
   `E:\data_acosys` dan **nama foldernya menyebut tokonya**, misalnya
   `toko_santri_gading011226` atau `santri_palur 011226`.
2. Di Chrome Lenovo buka **`ibu.urbacorp.biz.id/kirim-acosys`**
   (atau Pilih Toko → "Kirim salinan ACOSYS (dari Lenovo)").
3. **1. Cabang** → pilih Gading atau Palur. Terlihat tanggal data yang
   sedang dipakai app.
4. **2. Folder salinan** → *Pilih folder…* → pilih folder salinan tadi →
   Chrome bertanya izin mengunggah folder → *Upload*. Periksa ringkasan:
   nama folder, **tanggal penjualan terakhir**, ukuran.
5. **3. Kirim** → tunggu sampai "Terkirim ✓".
6. Data di app berubah setelah kiriman diolah. App lalu menulis
   "Data ACOSYS per <tanggal baru>".
   - **Bila persiapan langkah 2 sudah dipasang:** otomatis pukul **22.00 WIB**,
     atau segera lewat GitHub → *Actions → Sinkron ACOSYS → Run workflow*.
   - **Bila belum (kondisi 30 Nov 2026):** kabari pengelola app; kiriman diolah
     dari Mac. Halaman Kirim Data sengaja tidak menjanjikan jam, karena
     halaman itu tidak tahu apakah pengolah otomatis sudah aktif.

## Pengaman yang sudah ada

| Bila… | Yang terjadi |
|---|---|
| Folder Palur dipilih untuk Gading (atau sebaliknya) | **Ditolak** — data dua toko tidak bisa tercampur |
| Folder database **aktif** (baru berubah < 10 menit) | **Ditolak** — hanya salinan yang boleh |
| Folder tidak lengkap | Ditolak, disebutkan file mana yang kurang |
| Folder berisi tabel kata sandi / pelanggan | File itu **tidak pernah dibaca**; hanya 7 tabel yang dikirim |
| Kiriman rusak di jalan | Ditolak saat diolah (sidik jari SHA-256), data lama tetap tampil |
| Mengirim dua kali | Yang terbaru dipakai; data tidak pernah mundur ke versi lama |
| Hanya satu toko yang dikirim | Toko lain tidak tersentuh |
| Catatan dari chatbot (WA, harga, bayar) | Tidak pernah ikut terhapus |

## Cadangan: tanpa Chrome

Folder `agent/windows/` berisi `Kirim ke Toko Santri.bat` (PowerShell 2.0) yang
melakukan hal yang sama. Kekurangannya: perlu menyimpan `SYNC_KEY` di Lenovo
dan memakai TLS lama di Windows 7. Pakai hanya bila Chrome tidak bisa.

## Catatan

- **Dijalankan sungguhan 30 Nov 2026 di Chrome 109 / Windows 7 Lenovo** (lewat
  TeamViewer): masuk dengan kata sandi → Gading `toko_santri_gading231026`
  (8 bagian) dan Palur `santri_palur 271026 - Copy` (6 bagian) terkirim →
  diolah → D1 **identik 100%** dengan sebelumnya (barang 1391, nota 428,
  pembayaran 413, pemasukan 555). Chrome menanyakan "Upload N files to this
  site?" → *Upload*: itu hanya izin membaca folder; yang dikirim tetap 21 file.
- Folder `toko_santri_gading` dan `santri_palur` di `E:\data_acosys` adalah
  **database aktif** (datadir MySQL) — jangan dipilih; pakai folder salinannya.
- Mengirim satu toko ±27 MB → ±4,4 MB terkompres, 8 bagian; aman di batas gratis.
