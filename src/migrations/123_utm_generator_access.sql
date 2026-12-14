ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_tool_id_check;
ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_constraint_1;
ALTER TABLE user_tool_access ADD CONSTRAINT user_tool_access_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator'
));

ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_tool_id_check;
ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_constraint_1;
ALTER TABLE tool_security_requirements ADD CONSTRAINT tool_security_requirements_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator'
));

INSERT INTO tool_security_requirements (tool_id, requires_two_factor)
VALUES ('utm_generator', FALSE) ON CONFLICT (tool_id) DO NOTHING;
