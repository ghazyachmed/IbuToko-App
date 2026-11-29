-- Toko Santri – Cloudflare D1
-- acosys_* = salinan read-only dari ACOSYS (diganti utuh tiap sinkron).
-- app_*    = catatan baru dari aplikasi (chatbot/OCR/pembayaran). Tidak pernah
--            ditulis balik ke ACOSYS.

CREATE TABLE IF NOT EXISTS acosys_snapshot (
  branch       TEXT PRIMARY KEY CHECK (branch IN ('Gading','Palur')),
  as_of        TEXT NOT NULL,
  since        TEXT NOT NULL,
  exported_at  TEXT NOT NULL,
  source_db    TEXT NOT NULL,
  products     INTEGER NOT NULL,
  negative_stock INTEGER NOT NULL,
  future_dated INTEGER NOT NULL,
  imported_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS acosys_product (
  id          TEXT PRIMARY KEY,
  branch      TEXT NOT NULL,
  key         TEXT NOT NULL,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL,
  base_unit   TEXT NOT NULL,
  sell_price  REAL NOT NULL,
  min_stock   REAL NOT NULL,
  stock       REAL NOT NULL CHECK (stock >= 0),
  stock_raw   REAL,
  supplier    TEXT,
  detail_json TEXT NOT NULL,
  UNIQUE (branch, key)
);
CREATE INDEX IF NOT EXISTS idx_product_branch ON acosys_product(branch, name);

CREATE TABLE IF NOT EXISTS acosys_invoice (
  id         TEXT PRIMARY KEY,
  branch     TEXT NOT NULL,
  number     TEXT NOT NULL,
  date       TEXT NOT NULL,
  due_date   TEXT NOT NULL,
  supplier   TEXT NOT NULL,
  total      INTEGER NOT NULL,
  items_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoice_branch ON acosys_invoice(branch, date);

CREATE TABLE IF NOT EXISTS acosys_payment (
  id         TEXT PRIMARY KEY,
  branch     TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  date       TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  method     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_branch ON acosys_payment(branch, date);

CREATE TABLE IF NOT EXISTS acosys_income (
  id         TEXT PRIMARY KEY,
  branch     TEXT NOT NULL,
  date       TEXT NOT NULL,
  customer   TEXT NOT NULL,
  method     TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  reference  TEXT NOT NULL,
  account_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_income_branch ON acosys_income(branch, date);

CREATE TABLE IF NOT EXISTS acosys_account (
  id              TEXT PRIMARY KEY,
  branch          TEXT NOT NULL,
  name            TEXT NOT NULL,
  opening_balance INTEGER NOT NULL
);

-- Catatan baru dari aplikasi (disiapkan untuk tahap chatbot/OCR).
CREATE TABLE IF NOT EXISTS app_record (
  id           TEXT PRIMARY KEY,
  branch       TEXT NOT NULL CHECK (branch IN ('Gading','Palur')),
  kind         TEXT NOT NULL CHECK (kind IN ('payment','price','sell_price','transaction')),
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','cancelled')),
  payload_json TEXT NOT NULL,
  acosys_recorded INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_app_record ON app_record(branch, kind, status);
