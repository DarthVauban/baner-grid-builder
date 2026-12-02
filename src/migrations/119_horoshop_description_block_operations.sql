ALTER TABLE search_horoshop_product_field_operations
  ADD COLUMN mode TEXT NOT NULL DEFAULT 'condition',
  ADD COLUMN description_block_settings JSONB;

ALTER TABLE search_horoshop_product_field_operation_items
  ADD COLUMN description_block_status TEXT,
  ADD COLUMN description_block_message TEXT NOT NULL DEFAULT '';

ALTER TABLE search_horoshop_product_field_operations
  ADD CONSTRAINT horoshop_product_field_operations_mode_check CHECK (mode IN ('condition', 'description_block'));

ALTER TABLE search_horoshop_product_field_operation_items
  ADD CONSTRAINT horoshop_product_fields_item_desc_status_check
  CHECK (description_block_status IS NULL OR description_block_status IN ('updated', 'unchanged', 'skipped', 'failed'));
