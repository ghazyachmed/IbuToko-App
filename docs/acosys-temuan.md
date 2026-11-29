# Integrasi ACOSYS – Laporan Pemeriksaan & Rencana (29 Nov 2026)

Pemeriksaan lewat TeamViewer ke Lenovo toko (baca-saja: `sc`, `findstr`, `dir`,
`certutil`). Tidak ada login ke ACOSYS/MySQL produksi, tidak ada service/konfigurasi
yang diubah, tidak ada software dipasang di Lenovo, tidak ada port dibuka.
Angka uang, nama pelanggan, dan kredensial sengaja TIDAK ditulis di repo ini.

## 1. Identifikasi sistem (terverifikasi)

| Item | Hasil |
|---|---|
| Aplikasi | Acosys 3.1.32 (E-02), ©1997-2009 Aztechsoft |
| OS Lenovo | Windows 7 SP1 (6.1.7601), PowerShell 2.0 |
| Peran Lenovo | **Server** – ACOSYS konek ke `localhost` |
| Engine | **MySQL Server 4.1** (`mysqld-nt`), service `MySQL`, AUTO_START, RUNNING, port 3306 |
| Storage | **MyISAM** (`.frm` struktur, `.MYD` data, `.MYI` indeks) |
| datadir | `E:\data_acosys\` (basedir `C:\Program Files (x86)\MySQL\MySQL Server 4.1\`) |
| Alat bawaan | `mysqldump.exe` ada; 7-Zip/WinRAR tidak ada |

Database di `E:\data_acosys` (satu folder = satu database):

| Database | Ukuran | Data terakhir berubah | Catatan |
|---|---|---|---|
| `santri_palur` | 32,1 MB | 29/10/2026 | Aktif (Palur) |
| `toko_santri_gading` | 39,0 MB | 27/10/2026 | Aktif (Gading) |
| `santri_palur 271026 - Copy` | 32,1 MB | 27/10/2026 | Salinan manual |
| `santri_palur 310326` | 26,2 MB | 31/03/2026 | Salinan manual |
| `toko_santri_gading231026` | 39,3 MB | 23/10/2026 | Salinan manual |
| `toko_santri_gading010426` | 37,1 MB | 01/04/2026 | Salinan manual |
| `toko_santrigad040426` | 74,8 MB | 14/03/2026 | Salinan manual |
| `toko_santri_online` | 0,8 MB | 05/11/2026 | Belum diperiksa |

**Pembeda cabang = database terpisah.** Kolom `LOKASI` selalu 0; tabel `gudang`
Palur hanya "HEAD OFFICE".

## 2. Backup yang ada

- `E:\BACKUP_ACOSYS\01senin … 07minggu` + skrip `PERINTAH BACK UP\*.BAT`.
  Skrip hanya `COPY e:\DATA_ACOSYS\toko_santri\*.*` ke E: dan F:. Folder
  `toko_santri` **sudah tidak ada**, isi backup terakhir Jan–Mar 2026, dan tidak ada
  jadwal di Task Scheduler. **Backup otomatis praktis mati.**
- Tidak ada file dump `.sql` di drive C/D/E.
- Yang terbaru dan valid adalah salinan folder manual (Okt 2026) di atas.

**Penting:** database aktif di Lenovo tidak berubah sejak akhir Oktober 2026.
Perlu dipastikan: transaksi sehari-hari sekarang dicatat di PC mana? (Kemungkinan
PC kasir di toko, lalu foldernya disalin ke Lenovo secara berkala.)

## 3. Salinan yang diambil (Prioritas A)

- Sumber: `santri_palur 271026 - Copy` dan `toko_santri_gading231026`
  (bukan folder aktif). Ditarik lewat TeamViewer File Transfer; tidak ada file yang
  ditulis di Lenovo.
- Verifikasi: jumlah file & byte sama persis (184 / 32.114.895 dan 181 / 39.256.729);
  SHA-1 `penjualan.MYD` identik di Lenovo (`certutil`) dan Mac; manifest SHA-256
  untuk 365 file.
- Restore uji: MySQL 5.5.62 di Docker `--network none` (tanpa port); semua tabel
  di-upgrade/repair **pada salinan** dan lolos `mysqlcheck`.

## 4. Struktur database (sama untuk kedua cabang, ±60 tabel)

Tidak ada foreign key (MyISAM). Hampir semua tabel transaksi **tanpa primary key**;
kunci alami = `FAKTUR` (+`URUT` untuk detail).

| Tabel | Isi | Kolom kunci |
|---|---|---|
| `barang` | Katalog (Gading 984, Palur 678) | `KODE`*, `NAMA`, `KEL`, `SAT/SAT2/SAT3` + `KONVSAT*`, `SUPPLIER`, `HARGABELI`, `HPP`, `HARGAJUAL1..3`, `MINQTY`, `ACTIVE` (-1 = aktif) |
| `jenisbarang` | Kelompok barang | `KODE`*, `KETERANGAN` |
| `stock` | **Buku gerak stok** | `FAKTUR`, `TGL`, `KODE`, `SANDI`, `BRGIN`, `BRGOUT`, `HPP`, `SAT`, `KONVSAT` |
| `penjualan` / `detailjual` | Nota jual (header/baris) | `FAKTUR` `J/..`, `TGL`, `PENJUALAN`, `DISC`, `BAYAR`, `PIUTANG`, `KASIR` / `KODE`, `QTY`, `HARGA`, `DISC` |
| `pembelian` / `detailbeli` | Nota beli | `FAKTUR` `B/..`, `TGL`, `TGLTEMPO`, `SUPPLIER`, `PEMBELIAN`, `BAYAR`, `HUTANG`, `JNSBAYAR` / `KODE`, `QTY`, `SAT`, `HARGA` |
| `hpp` | Riwayat HPP per pembelian | `FAKTUR`, `TGL`, `KODE`, `QTYIN`, `HARGA`, `COST`, `HPP` |
| `supplier` | Pemasok (Gading 131, Palur 119) | `KODE`*, `NAMA`, `TEMPOBAYAR`, `PLAFONKREDIT` |
| `customer` | Pelanggan (data pribadi) | `KODE`* … |
| `account`, `setupaccount`, `posting` | Bagan akun & jurnal | `posting` **kosong** di kedua cabang |
| `orderpembelian`, `detailorderbeli` | PO ke pemasok (Palur dipakai) | |
| `detailopname`, `rekapopname`, `formopname` | Stok opname | |
| `transfer2` | Mutasi antar gudang | |
| `pengguna`, `wewenang`, `maswewenang` | User & hak akses – **berisi kata sandi, jangan pernah disinkron** | |
| `tmp*` | Tabel sementara per kasir – abaikan | |

Kode `SANDI` di `stock`: `01` beli (`B/`), `02` jual (`J/`), `06` penyesuaian
masuk (`G/`, opname/stok susulan), `07` penyesuaian keluar, `09` saldo awal
"Cut Off 31/12/2017", `11` keluar lain (pindah gudang/pesanan).

Cakupan riwayat: penjualan & stok sejak 2017/2018 sampai Okt 2026
(Gading ±75 rb nota, Palur ±48 rb nota); pembelian sejak 2018 (±2,4 rb / ±1,9 rb).

Catatan kualitas data:
- **Stok negatif** di data asli (`KONVSAT=0` = satuan dasar): Gading 9 barang
  (0 di antara barang aktif), **Palur 313 dari 678** – pembelian Palur jauh lebih
  sedikit dicatat daripada penjualannya, jadi stok Palur dari ACOSYS belum bisa
  dipercaya. App menampilkan "Perlu dicek" dan tidak menghitungnya sebagai harus beli.
- Palur punya 1 nota bertanggal 31/12/2026 (salah input tanggal).
- Tidak ada hutang tercatat (`HUTANG` = 0 semua); Gading 751 nota beli tanpa kode
  pemasok ("UMUM").
- Harga jual hanya nilai terkini di `barang`; riwayat harga jual diambil dari
  `detailjual.HARGA`.

## 5. Pemetaan ke fitur MVP

| Fitur MVP | Sumber ACOSYS | Catatan |
|---|---|---|
| Dashboard penjualan | `penjualan` (+`detailjual`) | per hari/bulan per cabang |
| Saldo / Buku Uang | `penjualan.BAYAR` − `pembelian.BAYAR` per hari | `posting` kosong → buku uang diturunkan, bukan dari jurnal |
| Buku Besar (nota per pemasok) | `pembelian` + `detailbeli` + `supplier` | |
| Katalog & klasifikasi | `barang` + `jenisbarang` | ganti `katalog.ts` |
| Ketersediaan stok | Σ(`BRGIN`−`BRGOUT`)×`KONVSAT` dari `stock` per `KODE` | klem ke 0 + tandai |
| Rekomendasi beli | stok vs `MINQTY`/`REORDER` + rata-rata `detailjual` 30 hari | |
| Riwayat harga beli | `detailbeli.HARGA`, `hpp.HPP` | harga beli = HPP + ongkir (glossary) |
| Riwayat harga jual | `detailjual.HARGA`, `barang.HARGAJUAL1` | |
| Utang & pembayaran pemasok | `pembelian.HUTANG/TGLTEMPO/BAYAR` | saat ini kosong → catatan pembayaran tetap di app |
| Chatbot / OCR (catat baru) | **tabel milik app**, bukan ACOSYS | |

## 6. Rekomendasi penyimpanan & integrasi

Kondisi nyata: ±40 MB per cabang, ±330 rb baris, tumbuh ±20 nota/hari/cabang;
sumber di MySQL 4.1 / Windows 7 tanpa akses internet masuk.

| Opsi | Penilaian |
|---|---|
| Google Drive | Bagus untuk arsip backup terenkripsi saja |
| Google Sheets | Tidak cocok (ratusan ribu baris, tanpa validasi) |
| JSON snapshot | Cocok sebagai langkah pertama (ringkasan read-only) |
| SQLite lokal | Bagus untuk analisis offline di Mac; bukan untuk akses internet |
| **Cloudflare D1** | **Rekomendasi** – app sudah di Cloudflare (Worker), SQL, gratis s/d 5 GB, Worker sebagai API privat + tool calling |
| Supabase Postgres | Alternatif bagus bila butuh auth/realtime; tambah satu vendor |
| API langsung ke ACOSYS | **Tidak** – harus membuka MySQL 4.1 ke internet |

Desain: D1 dengan dua kelompok tabel – `acosys_*` (salinan read-only, diganti
tiap sinkron, kolom `cabang`) dan `app_*` (catatan baru dari chatbot/OCR,
pembayaran, harga dari pemasok). App tidak pernah menulis ke ACOSYS.

## 7. Rencana sinkronisasi otomatis

1. Pemilik membuat user MySQL **read-only** (`SELECT, LOCK TABLES`) di PC sumber
   – perlu izin & dilakukan pemilik.
2. Batch harian (Task Scheduler, tanpa software baru): `mysqldump` tabel yang
   dibutuhkan saja (tanpa `pengguna`, `wewenang`, `customer`, `PICTURE`) → kirim
   keluar lewat HTTPS ke Worker (PowerShell 2.0 `System.Net.WebClient`) dengan
   token. Koneksi hanya keluar; tidak ada port dibuka.
3. Worker memvalidasi, memuat ke tabel staging, lalu tukar atomik ke `acosys_*`;
   simpan `synced_at` + checksum; app menampilkan "Data ACOSYS per …".
4. Tetap simpan dump terenkripsi mingguan ke folder Drive privat.
5. Sebelum itu: pastikan PC mana yang menjadi sumber transaksi harian (lihat §2).

## 8. Chatbot (tanpa SQL bebas)

- LLM hanya memanggil **fungsi bertipe** (function calling + structured output),
  mis. `ringkasan_penjualan(cabang, dari, sampai)`, `cek_stok(cabang, kode|nama)`,
  `riwayat_harga(cabang, kode, jenis)`, `nota_pemasok(cabang, supplier, periode)`,
  `usul_catat_harga_beli(...)`, `usul_catat_transaksi(...)`.
- Server menjalankan query tetap berparameter, membatasi cabang & rentang.
- Fungsi tulis hanya membuat **draft** di `app_*`; disimpan setelah pengguna
  menekan "Ya, simpan". Validasi server: harga jual ≥ harga beli terakhir,
  stok tidak negatif, cabang wajib.
- Urutan tetap: aturan → cache → server/LLM (lihat AGENTS.md).

## 8b. Impor tahap 1 (sudah jalan, lokal saja)

- `scripts/acosys_snapshot.py` membaca restore Docker → snapshot JSON (±3 MB) di
  `~/Ghazy/ACOSYS-Data/snapshot/`: barang aktif/bergerak, stok, 12 harga beli
  terakhir, gerak stok 120 hari, nota beli + bayar 365 hari, penjualan harian.
- `pnpm dev` di Mac ini otomatis memakai snapshot itu (label "Data ACOSYS per …");
  `ACOSYS_SNAPSHOT=off pnpm dev` untuk kembali ke simulasi.
- Build/deploy tetap simulasi (diperiksa: `dist/` tanpa jejak ACOSYS).
- Langkah berikut: login + Cloudflare D1 + Worker (bagian 6–8), baru data asli
  boleh online.

## 9. Laporan tindakan

Berhasil: identifikasi versi/engine/lokasi/backup; salinan Palur & Gading ke Mac
dengan verifikasi; restore terisolasi + analisis skema; arsip terenkripsi di
Google Drive privat (izin hanya pemilik).

Gagal/terbatas: unggah satu file >10 MB ditolak konektor → dipecah 2 bagian;
menu Maintenance ACOSYS tidak dibuka (butuh login).

Belum dilakukan: `toko_santri_online`; dump konsisten via `mysqldump` (butuh
kredensial pemilik); impor ke D1; perbaikan skrip backup harian (perubahan
produksi, perlu izin); memastikan PC sumber transaksi harian.

## 10. Lokasi file

- Mac (privat, di luar repo): `~/Ghazy/ACOSYS-Data/`
  - `raw_20261129/` salinan mentah, `MANIFEST_raw_20261129.sha256`
  - `acosys_raw_20261129.tar.gz(.enc)`, `KEY_acosys_raw_20261129.txt` (kunci, chmod 600)
  - `analysis/schema_gading.sql`, `analysis/schema_palur.sql`
  - `restore_work/` salinan kerja; container Docker `acosys-restore`
- Google Drive (akun yang terhubung): `Toko Santri / ACOSYS Integration / Raw Backup`
  – `acosys_raw_20261129.tar.gz.enc.part-aa/ab` + `CHECKSUMS_acosys_raw_20261129.txt`
