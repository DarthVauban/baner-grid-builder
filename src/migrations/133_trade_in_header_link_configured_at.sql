ALTER TABLE trade_in_calculators ADD COLUMN header_link_configured_at TIMESTAMPTZ;

UPDATE trade_in_calculators SET header_link_configured_at = updated_at WHERE header_link_url IS NOT NULL;
