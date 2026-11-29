-- Kotak masuk sinkron otomatis: agen di PC kasir mengunggah ekspor ACOSYS
-- (gzip, base64, dipotong) ke sini; GitHub Actions mengolahnya ke acosys_*.
CREATE TABLE IF NOT EXISTS sync_inbox (
  batch_id     TEXT NOT NULL,
  branch       TEXT NOT NULL CHECK (branch IN ('Gading','Palur')),
  part         INTEGER NOT NULL CHECK (part >= 0),
  parts        INTEGER NOT NULL CHECK (parts BETWEEN 1 AND 64),
  sha256       TEXT NOT NULL,
  data         TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT,
  PRIMARY KEY (batch_id, part)
);
CREATE INDEX IF NOT EXISTS idx_sync_inbox_pending ON sync_inbox(processed_at, branch, created_at);
