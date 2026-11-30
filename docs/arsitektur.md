# Evaluasi Arsitektur Sistem — Toko Santri (29 Nov 2026)

Evaluasi ini berdasarkan **kondisi nyata dan angka terukur**, bukan asumsi.
Setiap keputusan dicatat dengan alasan, alternatif, dan kapan keputusan itu
perlu ditinjau ulang.

## 1. Konteks dan kebutuhan

| | Nilai |
|---|---|
| Pengguna | 1 pemilik (Ibu, bukan orang teknis, memakai HP) + pengunjung tanpa akses data |
| Cabang | Gading dan Palur (data terpisah) |
| Data | ±4 MB di D1; 1.391 barang, 428 nota beli, 555 hari penjualan (jendela 365 hari) |
| Beban | Puluhan permintaan API per hari; puncak = Ibu membuka app + bertanya |
| Sumber kebenaran | ACOSYS (MySQL 4.1, MyISAM) di Lenovo toko, tanpa akses internet masuk |
| Anggaran | Rp 0 — wajib tetap di Cloudflare Free plan |

**Kebutuhan non-fungsional utama** (urut prioritas): kerahasiaan data keuangan
→ benar (angka tidak boleh dikarang) → mudah dipakai orang tua → murah → cepat.

## 2. Arsitektur sekarang

```mermaid
flowchart LR
  subgraph HP["HP Ibu (PWA)"]
    UI["React SPA<br/>aturan Tanya & Catat di HP"]
    OB["Outbox (antrian kirim)<br/>Token bucket AI"]
    SW["Service worker<br/>(hanya file statis)"]
  end
  subgraph CF["Cloudflare (edge, Singapura)"]
    ASSETS["Workers Assets / CDN<br/>dist/ — gratis, tidak lewat Worker"]
    W["Worker ibutoko-app<br/>/api/* saja"]
    RL["Rate limit per IP"]
    D1[("D1 toko-santri<br/>APAC, 4 MB")]
    AI["Workers AI<br/>Llama 3.3 70B"]
    LOG["Workers Logs"]
  end
  subgraph TOKO["Toko (offline)"]
    AC[("ACOSYS<br/>MySQL 4.1")]
  end
  MAC["Mac pemilik<br/>Docker restore → snapshot"]

  UI -->|HTML/JS/CSS| ASSETS
  UI -->|cookie sesi| W
  OB -->|POST /api/records| W
  W --> RL
  W -->|query berparameter| D1
  W -->|hanya teks chat| AI
  W --> LOG
  AC -.->|salin folder (TeamViewer)| MAC
  MAC -.->|wrangler d1 execute| D1
```

**Komponen Worker** (`worker/`):

| Modul | Tanggung jawab (Single Responsibility) |
|---|---|
| `index.ts` | Pintu masuk: file statis vs API, header keamanan, log terstruktur, batas error |
| `routes.ts` | Tabel rute + rantai pemeriksaan (batas laju → siap → sesi → asal → handler) |
| `auth.ts` | Kunci link, sandi opsional, cookie sesi HMAC dengan sidik jari kunci |
| `repo.ts` | **Repository**: semua SQL, selalu berparameter; di balik interface `AppRepo` |
| `records.ts` | Validasi catatan, **satu strategi per jenis** (Strategy, Open/Closed) |
| `data.ts` | Susun respons data sebagai teks + `TtlCache` |
| `limits.ts` | Rate limit per IP + kuota harian (`api_usage`) |
| `ai.ts` | Terjemahkan kalimat bebas → formulir tetap (bukan jawaban) |
| `http.ts` | Utilitas: JSON, batas ukuran body, cek asal (CSRF) |

**Prinsip yang dipakai**: Dependency Inversion (handler bergantung pada
`AppRepo`, bukan D1 → bisa diuji dengan repo tiruan), Open/Closed (rute dan
jenis catatan baru = tambah satu baris), Repository, Strategy, Chain of
Responsibility (pemeriksaan rute), Outbox (pengiriman andal).

## 3. Keputusan arsitektur (ADR singkat)

| # | Keputusan | Alternatif yang ditolak | Alasan | Tinjau ulang bila |
|---|---|---|---|---|
| 1 | **Satu Worker (monolit modular)** | Microservices | 1 pemilik, beban puluhan req/hari. Microservices menambah latensi antar-layanan, biaya, dan titik gagal tanpa manfaat. Modul sudah terpisah rapi, jadi bisa dipecah kapan saja | Ada tim terpisah per fitur, atau satu fitur butuh skala/rilis sendiri |
| 2 | **Cloudflare D1** | Supabase, Google Sheets, API langsung ke ACOSYS | Satu vendor dengan hosting; SQL; gratis 5 GB; latensi edge. Sheets tidak tahan ratusan ribu baris. API langsung = membuka MySQL 4.1 ke internet | Butuh realtime multi-pengguna, atau > 5 GB |
| 3 | **Salinan (snapshot) ACOSYS, read-only** | Tulis ke ACOSYS / sinkron dua arah | ACOSYS produksi tidak boleh disentuh; data baru dari app dipisah di `app_record` | Toko ganti sistem kasir yang punya API resmi |
| 4 | **Aturan → cache → AI** | LLM menjawab langsung / Text-to-SQL | Angka selalu dari data, tidak dikarang. AI hanya mengisi formulir dengan maksud dari daftar tetap | Aturan sering gagal pada kalimat umum |
| 5 | **Link sekali ketuk** | Sandi / login Google | Ibu tidak perlu mengetik; link bisa dicabut seketika (sidik jari kunci di cookie) | Ada lebih dari satu pengguna berwenang |
| 6 | **Data asli tidak disimpan di HP** | Cache offline data | HP hilang ≠ data bocor. Offline = tampil simulasi berlabel | Ibu butuh membuka data tanpa sinyal |
| 7 | **Respons data sebagai teks jadi** | Parse + stringify | Batas CPU 10 ms Free plan; 3 MB JSON di-parse ulang akan melewatinya | Pindah ke paket berbayar |

## 3b. Alur deploy (otomatis)

```text
git push ke main
  → Cloudflare Workers Builds (terhubung ke GitHub ghazyachmed/IbuToko-App, branch produksi: main)
  → npm run build  = tsc  +  43 tes Vitest  +  vite build  +  prerender (+ CSS penting)
  → npx wrangler deploy  (Worker + aset statis + binding D1/AI/rate limit)
  → live di ibu.urbacorp.biz.id ±1 menit setelah push
```

- Bila **satu tes gagal**, build berhenti dan versi lama tetap live.
- Branch lain tidak pernah menjadi produksi; hanya `main`.
- **Yang masih manual:** migrasi skema D1 baru (`migrations/000N_*.sql`)
  dijalankan sekali dengan `npx wrangler d1 migrations apply toko-santri --remote`
  **sebelum** push kode yang memakainya. Workers Builds tidak menjalankan migrasi.
- Rollback: pilih versi sebelumnya di dashboard Workers → Deployments.

## 4. Evaluasi per atribut kualitas

### Scalability
- **Horizontal otomatis**: Worker berjalan di ratusan lokasi Cloudflare tanpa
  konfigurasi; file statis dari CDN tidak memakai kuota Worker sama sekali.
- **Ruang tumbuh** (lihat §5): beban sekarang < 1% dari batas gratis.
- **Batas nyata**: D1 satu region (APAC) dan satu penulis. Untuk 2 toko ini
  bukan masalah; untuk ratusan toko perlu sharding per toko (D1 mendukung
  banyak database) atau read replication.

### Performance (terukur 29 Nov 2026)
| Ukuran | Hasil |
|---|---|
| `/api/health`, `/api/session` | TTFB 117–131 ms (edge SIN) |
| `/api/data` | 3,13 MB mentah → **276 KB** terkirim (brotli); TTFB 0,6–1,3 s |
| Lighthouse HP (4G lambat, simulasi; median 5×) | Performa **99**, **LCP 1,79 s** (maks 2,47 s), FCP 1,64 s, **CLS 0**, TBT ≤ 8 ms |
| Lighthouse desktop | Performa 99, LCP 0,77 s, CLS 0, TBT 0 ms |
| Bundle JS awal | 88,6 KB (gzip); Tanya & Catat terpisah 10,5 KB, di-prefetch saat senggang |

Yang sudah dioptimalkan (LCP HP 2,9 s → 1,79 s):
- **Prerender saat build**: `pilih-toko.html` di-*hydrate* (DOM dipakai ulang),
  `app.html` mendapat header pink; tampilan muncul sebelum JavaScript.
- **CSS penting disematkan** (beasties, ±9 KB) + dua `@font-face` utama; CSS
  penuh dipindah ke akhir body tanpa skrip inline (CSP tetap ketat).
- **Animasi masuk pertama dilewati** di halaman prerender, sehingga judul
  terhitung sebagai konten sejak gambar pertama; transisi antar-layar tetap beranimasi.
- **Code splitting** Tanya & Catat + prefetch saat senggang.
- Pengunjung tampil tanpa menunggu server; preload dua font penting; cache
  data 5 menit di memori Worker; kolom + indeks `product_key`.

**Sisa yang paling berdampak**: (1) cache data di **Cache API edge** agar
dipakai bersama antar-isolate; (2) jalur pemilik sengaja menunggu data asli
(±1 s) agar tidak sempat melihat angka simulasi — bisa diganti kerangka
"Memuat data…" bila terasa lambat.

### Reliability
- **Outbox**: catatan dikirim berurutan, diulang saat sinyal jelek (backoff),
  dan Ibu diberi tahu bila server menolak. Tulis bersifat idempoten
  (`INSERT OR IGNORE` per id) sehingga pengulangan tidak menggandakan data.
- **Validasi di server** untuk semua tulisan (nota ada, jumlah ≤ nilai nota,
  harga jual ≥ harga beli terakhir).
- **Gerbang kualitas**: 43 tes otomatis wajib lolos sebelum build/deploy.
- **Pemulihan data**: D1 Time Travel (pemulihan ke titik waktu 7 hari, bawaan)
  + arsip snapshot terenkripsi di Google Drive.
- **Sinkron ACOSYS**: manual dari Chrome di Lenovo (`docs/kirim-dari-lenovo.md`), diolah otomatis
  oleh GitHub Actions; otomatis penuh dari PC kasir siap dipasang (`docs/sinkron-otomatis.md`).

### Availability
- Edge Cloudflare (SLA platform), tanpa server yang harus menyala; app tidak
  bergantung pada Mac menyala 24 jam.
- Bila API/D1 gagal: app tetap terbuka (service worker + file statis) dengan
  data simulasi **berlabel**; tidak ada layar kosong.
- `/api/health` (ringan) dan `/api/health?deep=1` (cek D1) untuk pemantauan uptime.
- Titik gagal tunggal yang tersisa: D1 satu region, dan alur sinkron manual.

### Security (model ancaman ringkas, STRIDE)
| Ancaman | Kontrol |
|---|---|
| **Spoofing** (orang lain masuk) | Link acak 256-bit; cookie HMAC + sidik jari kunci (ganti link = semua sesi lama batal); rate limit login 5/menit/IP + perlambatan jawaban salah |
| **Tampering** (ubah data) | Semua tulis tervalidasi di server; cek asal (CSRF); `acosys_*` read-only dari API |
| **Repudiation** | Log terstruktur tiap permintaan (metode, jalur, status, durasi; tanpa data pribadi) di Workers Logs |
| **Information disclosure** | Data hanya setelah sesi; `no-store`; tidak disimpan di HP/SW; noindex; `workers.dev` ditutup; tabel kata sandi/pelanggan ACOSYS tidak pernah dibaca |
| **Denial of service** | Proteksi DDoS Cloudflare; rate limit per IP; kuota harian; file statis tidak lewat Worker |
| **Elevation of privilege** | Tidak ada peran admin di API; AI tidak bisa menulis atau menjalankan apa pun |

Injeksi: **SQL** (semua query berparameter, dikunci tes statis), **HTML/XSS**
(React escape, CSP `script-src 'self'`, tanpa `innerHTML`), **prompt injection**
(maksud AI dari daftar tetap), **header/redirect** (nilai tetap). Lihat
`tests/security.test.ts`. Header: CSP, HSTS (+preload), X-Frame-Options DENY,
COOP, Referrer-Policy no-referrer, Permissions-Policy.

**Perlu tindakan pemilik di dashboard Cloudflare** (token saya tidak punya
izin zona): aktifkan **Always Use HTTPS** (saat ini `http://` belum dialihkan,
walau HSTS sudah dipasang) dan **Bot Fight Mode**.

### Maintainability
- Modul kecil dengan satu tanggung jawab; aturan proyek di `AGENTS.md`;
  keputusan produk di `docs/PRD.md`; dokumen ini untuk arsitektur.
- Tes sebagai dokumentasi perilaku (`tests/`), termasuk tes keamanan yang
  menggagalkan build bila ada regresi.
- Satu bahasa (TypeScript) dari HP sampai Worker.

## 5. Kapasitas vs batas gratis Cloudflare

| Sumber daya | Batas gratis/hari | Pemakaian per kejadian | Pengaman | Ruang |
|---|---|---|---|---|
| Request Worker | 100.000 | 3 per buka app (session, data, records) | Rate limit 60/menit/IP | > 1.000× pemakaian sekarang |
| CPU per request | 10 ms | Data disusun sebagai teks | Cache 5 menit | Aman |
| D1 baca | 5 juta baris | ±2.800 per muat data penuh | Maks 1.200 muat/hari (3,4 jt) | Aman |
| D1 tulis | 100.000 baris | 1 per catatan + 1 per hitung kuota; ±2.800 per sinkron; 1 per simpan riwayat chat | Maks 2.000 catatan + 5.000 simpan chat/hari | Aman |
| Workers AI | 10.000 neuron | ±30–40 per terjemahan | Maks 250/hari + token bucket di HP | Aman |
| D1 simpan | 5 GB | ±1 KB per catatan | — | ±5 juta catatan |

Paket gratis tidak pernah ditagih; bila batas terlewati, permintaan ditolak
(dengan pesan "Batas harian tercapai"), bukan dikenai biaya.

## 6. Mode kegagalan

| Kejadian | Yang terjadi | Mitigasi |
|---|---|---|
| Sinyal HP putus saat mencatat | Catatan menunggu di outbox, diulang | Ibu diberi tahu bila gagal permanen |
| D1 error | API 500 JSON singkat (tanpa jejak stack) | Log `error` di Workers Logs; health deep = 503 |
| Kuota harian habis | 429 + pesan jelas | Reset 07.00 WIB |
| Link bocor | Orang lain bisa masuk | `scripts/make_access_link.sh` = link baru, semua sesi lama batal |
| Lenovo/ACOSYS rusak | D1 tetap berisi salinan terakhir | Arsip terenkripsi di Drive + Time Travel D1 |
| Deploy rusak | Build gagal sebelum deploy bila tes gagal | Rollback versi di dashboard Workers |

## 7. Risiko dan kekurangan (jujur)

1. **Sinkron ACOSYS masih dipicu manual** (dari Lenovo) dan data D1 per akhir Oktober 2026
   sampai salinan baru dikirim.
   PC sumber transaksi harian juga belum dipastikan.
2. **Stok Palur di ACOSYS tidak bisa dipercaya** (303 barang minus); app
   menandainya "Perlu dicek".
3. **Satu kunci untuk satu pemilik**; belum ada audit siapa melakukan apa
   bila nanti ada beberapa pengguna.
4. Jalur pemilik menunggu data asli (±1 s, 276 KB) sebelum tampil — disengaja.
5. **SEO 63 di Lighthouse** — disengaja (noindex) karena ini aplikasi
   internal berisi data keuangan.
6. `http://` belum dialihkan ke `https://` (butuh pengaturan zona).
7. Belum ada object storage (R2) untuk foto bukti bayar/nota (OCR).

## 8. Roadmap dengan pemicu

| Langkah | Pemicu | Manfaat |
|---|---|---|
| Always Use HTTPS + Bot Fight Mode (dashboard) | Sekarang | Tutup celah MitM pertama kali buka |
| Sinkron otomatis dari PC kasir (agen sudah jadi, `docs/sinkron-otomatis.md`) | Bila ada akses ke PC kasir Gading/Palur | Data terbaru tiap pagi tanpa campur tangan |
| R2 untuk foto nota/bukti bayar + OCR | Saat fitur foto nota dimulai | Bukti tersimpan aman, gratis s/d 10 GB |
| Cloudflare Queues untuk OCR/AI berat | Bila ada pekerjaan > 10 ms CPU atau lonjakan | Kerja di latar, tidak menahan Ibu |
| Cache API edge untuk `/api/data` | Bila pemakaian D1 baca mendekati 50% | Cache dipakai bersama antar-isolate |
| Pecah jadi beberapa Worker (service bindings) | Ada tim/fitur dengan siklus rilis sendiri | Isolasi kegagalan dan rilis |
| Sharding D1 per toko | Lebih dari ±20 toko atau > 1 GB | Skala tulis dan isolasi data |

## 9. Checklist kualitas

| Area | Status | Bukti |
|---|---|---|
| Scalability, Availability | ✅ | Serverless edge + CDN; §4, §5 |
| Performance | ✅ | §4 (Lighthouse HP 99, desktop 99) |
| Reliability | ✅ | Outbox, idempoten, tes, Time Travel |
| Security, WAF/DDoS, MitM | ✅ / ⚠️ Always Use HTTPS | §4 Security |
| SQLi, HTML injection, lainnya | ✅ | `tests/security.test.ts` |
| Algoritma & struktur data | ✅ | Token bucket, outbox (antrian), TTL cache, Map/Set untuk pencarian |
| OOP, SOLID, design pattern | ✅ | §2 (Repository, Strategy, Chain, Outbox; `D1Repo`, `TtlCache`, `TokenBucket`, `Outbox`) |
| Maintainability, refactoring | ✅ | Worker dipecah 9 modul |
| Object storage | ⏳ | Belum perlu (roadmap R2) |
| Serverless | ✅ | Workers + D1 + Workers AI |
| Queue (bursty) | ✅ HP / ⏳ server | Outbox di HP; Queues di roadmap |
| Observability | ✅ | Workers Logs, log terstruktur, `/api/health`, Cloudflare Web Analytics (RUM) |
| Microservice | ➖ sengaja tidak | ADR #1 |
| Main thread, rendering, async | ✅ | TBT ≤ 8 ms; prerender + hydrate; code splitting; kirim async |
| Garbage collection | ✅ | Cache TTL melepas referensi; data asli tidak ditimbun di HP |
| DB indexing, query optimization | ✅ | Indeks per tabel; `product_key` menggantikan scan `json_extract` |
| Caching | ✅ | Memori Worker 5 menit, CDN untuk aset (immutable 1 tahun) |
| Scaling, load balancing | ✅ | Otomatis oleh Cloudflare (anycast) |
| CDN | ✅ | Workers Assets |
| Rate limiting (token/leaky bucket, fixed/sliding window) | ✅ | Token bucket (HP), leaky bucket (outbox), fixed window harian (`api_usage`), window 60 s per IP (binding Cloudflare) |
| Aksesibilitas Lighthouse | ✅ 100 | §4 |
| CLS / LCP | ✅ CLS 0 / LCP HP 1,79 s | §4 |
| TDD | ✅ | 43 tes (termasuk prerender & keamanan), gerbang build |
| SEO-friendly | ➖ sengaja noindex | Aplikasi internal; metadata dan HTML semantik tetap ada |
