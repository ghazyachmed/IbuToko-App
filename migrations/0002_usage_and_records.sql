-- Kuota harian API (menjaga agar tetap di Free Tier) + indeks catatan app.
CREATE TABLE IF NOT EXISTS api_usage (
  day   TEXT NOT NULL,
  kind  TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);
CREATE INDEX IF NOT EXISTS idx_app_record_created ON app_record(created_at);
