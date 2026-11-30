-- Riwayat Tanya & Catat per HP per cabang: percakapan pekan ini + ketikan
-- yang belum terkirim. Disimpan di cloud (bukan di HP) karena jawabannya memuat
-- data asli toko. Satu baris per HP+cabang, ditimpa tiap kali (tidak menumpuk);
-- baris dari pekan lalu dianggap kosong oleh Worker.
CREATE TABLE IF NOT EXISTS app_chat (
  device      TEXT NOT NULL,
  branch      TEXT NOT NULL CHECK (branch IN ('Gading','Palur')),
  week        TEXT NOT NULL,
  items_json  TEXT NOT NULL,
  draft       TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (device, branch)
);
