ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_tool_id_check;
ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_constraint_1;
ALTER TABLE user_tool_access ADD CONSTRAINT user_tool_access_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages', 'horoshop_selections'
));

ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_tool_id_check;
ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_constraint_1;
ALTER TABLE tool_security_requirements ADD CONSTRAINT tool_security_requirements_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages', 'horoshop_selections'
));

INSERT INTO tool_security_requirements (tool_id, requires_two_factor)
VALUES ('horoshop_selections', FALSE) ON CONFLICT (tool_id) DO NOTHING;

CREATE TABLE search_horoshop_selections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES search_horoshop_connections(id) ON DELETE CASCADE,
  generation UUID NOT NULL,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('fixed', 'dynamic')),
  filters JSONB,
  included JSONB NOT NULL DEFAULT '[]'::jsonb,
  excluded JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE search_horoshop_selection_members (
  selection_id UUID NOT NULL REFERENCES search_horoshop_selections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opened_at TIMESTAMPTZ,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (selection_id, user_id)
);
CREATE INDEX search_horoshop_selection_users ON search_horoshop_selection_members (user_id);

-- Each user works on an independent photo queue, even for a shared selection.
ALTER TABLE search_horoshop_photo_selections
  ADD COLUMN global_selection_id UUID REFERENCES search_horoshop_selections(id) ON DELETE SET NULL,
  ADD COLUMN personal BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX search_horoshop_active_photo_copy
  ON search_horoshop_photo_selections (global_selection_id, created_by)
  WHERE global_selection_id IS NOT NULL;
