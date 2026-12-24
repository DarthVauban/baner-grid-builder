ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_tool_id_check;
ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_constraint_1;
ALTER TABLE user_tool_access ADD CONSTRAINT user_tool_access_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages', 'horoshop_selections', 'horoshop_modification_parameters', 'seller_photos'
));

ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_tool_id_check;
ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_constraint_1;
ALTER TABLE tool_security_requirements ADD CONSTRAINT tool_security_requirements_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages', 'horoshop_selections', 'horoshop_modification_parameters', 'seller_photos'
));

INSERT INTO tool_security_requirements (tool_id, requires_two_factor)
VALUES ('seller_photos', FALSE) ON CONFLICT (tool_id) DO NOTHING;

CREATE TABLE seller_photo_selections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store TEXT NOT NULL,
  share_token TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX seller_photo_owner_idx ON seller_photo_selections(owner_id, created_at DESC);

CREATE TABLE seller_photo_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  selection_id UUID NOT NULL REFERENCES seller_photo_selections(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  sku TEXT NOT NULL,
  folder TEXT NOT NULL,
  CHECK (name <> '' OR sku <> ''),
  UNIQUE (selection_id, position),
  UNIQUE (selection_id, folder)
);

CREATE TABLE seller_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES seller_photo_items(id) ON DELETE CASCADE,
  upload_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (item_id, upload_id)
);
