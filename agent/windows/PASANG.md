# Pasang agen sinkron di PC kasir (±15 menit per toko, lewat TeamViewer)

Agen ini **hanya membaca** 7 tabel ACOSYS (barang, jenisbarang, supplier,
stock, pembelian, detailbeli, penjualan) dan **mengirim keluar** lewat HTTPS
tiap malam. Tidak mengubah ACOSYS, tidak menyentuh transaksi, tidak membuka
port, tidak memasang software baru. Tabel kata sandi kasir dan data pelanggan
tidak bisa dibaca (user MySQL-nya tidak diberi izin).

Lakukan saat toko tutup. Ulangi untuk Gading dan Palur.

## 1. Cek dulu (baca-saja)
Di Command Prompt PC kasir:
```bat
sc qc MySQL
findstr /i "datadir" "C:\Program Files (x86)\MySQL\MySQL Server 4.1\my.ini"
powershell -Command "$PSVersionTable.PSVersion; [Environment]::Version"
```
Catat: lokasi `bin` MySQL, nama database toko ini, versi PowerShell/.NET.

## 2. User MySQL khusus-baca (pemilik/pengelola yang menjalankan)
Masuk ke klien MySQL dengan akun admin ACOSYS (sandi diketik sendiri oleh
pemilik), lalu (ganti `toko_santri_gading` dan sandinya):
```sql
GRANT SELECT ON toko_santri_gading.barang      TO 'sync_ro'@'localhost' IDENTIFIED BY 'SANDI_BARU_PANJANG';
GRANT SELECT ON toko_santri_gading.jenisbarang TO 'sync_ro'@'localhost';
GRANT SELECT ON toko_santri_gading.supplier    TO 'sync_ro'@'localhost';
GRANT SELECT ON toko_santri_gading.stock       TO 'sync_ro'@'localhost';
GRANT SELECT ON toko_santri_gading.pembelian   TO 'sync_ro'@'localhost';
GRANT SELECT ON toko_santri_gading.detailbeli  TO 'sync_ro'@'localhost';
GRANT SELECT ON toko_santri_gading.penjualan   TO 'sync_ro'@'localhost';
GRANT LOCK TABLES ON toko_santri_gading.*      TO 'sync_ro'@'localhost';
```
`LOCK TABLES` hanya berlaku pada tabel yang boleh dibaca. User ini tidak bisa
mengubah, menghapus, atau membaca tabel lain.

## 3. Salin agen
Buat folder `C:\TokoSantriSync`, salin `acosys-sync.ps1`, `setup-secrets.ps1`,
`task.xml`, dan `config.example.ps1` → ubah nama jadi `config.ps1`, isi
cabang, nama database, dan lokasi `bin` MySQL.

## 4. Simpan rahasia (terenkripsi, hanya untuk akun Windows ini)
```bat
cd C:\TokoSantriSync
powershell -NoProfile -ExecutionPolicy Bypass -File setup-secrets.ps1
```
Masukkan sandi `sync_ro` dan `SYNC_KEY` (diberikan pemilik). Keduanya disimpan
terenkripsi DPAPI; tidak ada sandi tertulis biasa.

## 5. Uji tanpa mengirim, lalu kirim sekali
```bat
powershell -NoProfile -ExecutionPolicy Bypass -File acosys-sync.ps1 -DryRun
powershell -NoProfile -ExecutionPolicy Bypass -File acosys-sync.ps1
```
Lihat `agent.log`. "Selesai: N potongan terkirim" = berhasil. Data muncul di app
setelah GitHub Actions memprosesnya (malam itu, atau jalankan workflow manual).

## 6. Jadwalkan tiap malam
```bat
schtasks /Create /TN "Toko Santri Sinkron" /XML C:\TokoSantriSync\task.xml
```
Jalan 21.30 tiap hari; bila PC mati saat itu, jalan saat PC menyala lagi.

## Mencabut
`schtasks /Delete /TN "Toko Santri Sinkron" /F`, hapus folder, dan di MySQL:
`DROP USER 'sync_ro'@'localhost';` (MySQL 4.1: `REVOKE ALL PRIVILEGES ...` lalu
`DELETE FROM mysql.user WHERE User='sync_ro'; FLUSH PRIVILEGES;`).
Ganti `SYNC_KEY` di Cloudflare agar kunci lama mati.
