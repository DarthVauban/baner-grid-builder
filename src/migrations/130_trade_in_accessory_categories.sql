ALTER TABLE trade_in_calculators ADD COLUMN accessory_category_ids JSONB
  CHECK (jsonb_typeof(accessory_category_ids) = 'array');
