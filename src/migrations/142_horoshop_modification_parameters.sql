ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_tool_id_check;
ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_constraint_1;
ALTER TABLE user_tool_access ADD CONSTRAINT user_tool_access_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages', 'horoshop_selections', 'horoshop_modification_parameters'
));

ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_tool_id_check;
ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_constraint_1;
ALTER TABLE tool_security_requirements ADD CONSTRAINT tool_security_requirements_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages', 'horoshop_selections', 'horoshop_modification_parameters'
));

INSERT INTO tool_security_requirements (tool_id, requires_two_factor)
VALUES ('horoshop_modification_parameters', FALSE) ON CONFLICT (tool_id) DO NOTHING;

CREATE TABLE search_horoshop_parameter_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES search_horoshop_connections(id) ON DELETE CASCADE,
  generation UUID NOT NULL,
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  selection_id UUID REFERENCES search_horoshop_selections(id) ON DELETE SET NULL,
  selection_revision INTEGER NOT NULL,
  selection_name TEXT NOT NULL,
  changes JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','running','verified','partial','failed','unverified')),
  results JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX search_horoshop_parameter_operations_actor
  ON search_horoshop_parameter_operations (actor_id, selection_id, created_at DESC);
