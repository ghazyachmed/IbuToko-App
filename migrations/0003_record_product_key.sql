-- Kolom biasa (bukan json_extract) untuk mencari info harga per barang dengan indeks.
ALTER TABLE app_record ADD COLUMN product_key TEXT;
UPDATE app_record SET product_key = json_extract(payload_json, '$.productKey') WHERE product_key IS NULL;
CREATE INDEX IF NOT EXISTS idx_app_record_product ON app_record(kind, branch, product_key, created_at);
