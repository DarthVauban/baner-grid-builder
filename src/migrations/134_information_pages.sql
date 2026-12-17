ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_tool_id_check;
ALTER TABLE user_tool_access DROP CONSTRAINT IF EXISTS user_tool_access_constraint_1;
ALTER TABLE user_tool_access ADD CONSTRAINT user_tool_access_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages'
));

ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_tool_id_check;
ALTER TABLE tool_security_requirements DROP CONSTRAINT IF EXISTS tool_security_requirements_constraint_1;
ALTER TABLE tool_security_requirements ADD CONSTRAINT tool_security_requirements_tool_id_check CHECK (tool_id IN (
  'banner_grid', 'product_selection', 'blog_publications', 'chat', 'applications', 'form_builder',
  'used_smartphones_catalog', 'trade_in', 'trade_in_calculator', 'store_map', 'facebook_group_publications',
  'horoshop_related_products', 'horoshop_photo_parser', 'online_support', 'popup_banners',
  'horoshop_catalog_menu', 'horoshop_cart_theme', 'horoshop_title_labels', 'horoshop_checkout_telegram',
  'horoshop_stickers', 'horoshop_popularity', 'horoshop_feeds', 'site_themes', 'horoshop_product_fields',
  'utm_generator', 'information_pages'
));

INSERT INTO tool_security_requirements (tool_id, requires_two_factor)
VALUES ('information_pages', FALSE) ON CONFLICT (tool_id) DO NOTHING;

CREATE TABLE information_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  draft JSONB NOT NULL,
  published JSONB,
  published_path TEXT,
  connection_generation UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_generation, published_path)
);

INSERT INTO application_forms (id, name, title, description, styles)
VALUES ('a7461b5a-541f-4469-8434-19d14089d396', 'Ремонт смартфона', 'Заявка на ремонт смартфона',
        'Вкажіть модель і опишіть несправність. Майстер зв’яжеться з вами.',
        '{"buttonBackgroundColor":"#FFD500","buttonTextColor":"#1F1F1F"}'::JSONB);

INSERT INTO application_form_fields (id, form_id, key, label, type, required, sort_order, show_in_summary) VALUES
  (gen_random_uuid(), 'a7461b5a-541f-4469-8434-19d14089d396', 'contact_phone', 'Ваш телефон', 'phone', TRUE, 0, TRUE),
  (gen_random_uuid(), 'a7461b5a-541f-4469-8434-19d14089d396', 'device_model', 'Модель смартфона', 'text', TRUE, 1, TRUE),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'a7461b5a-541f-4469-8434-19d14089d396', 'service', 'Послуга', 'select', FALSE, 2, FALSE),
  (gen_random_uuid(), 'a7461b5a-541f-4469-8434-19d14089d396', 'issue', 'Опис несправності', 'textarea', TRUE, 3, FALSE);

INSERT INTO application_form_field_options (field_id, value, label, sort_order) VALUES
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'diagnostics', 'Діагностика', 0),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'screen', 'Екран і скло', 1),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'charging', 'Акумулятор і заряджання', 2),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'body', 'Корпус і задня панель', 3),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'camera', 'Камери', 4),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'audio', 'Динаміки й мікрофони', 5),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'connectors', 'Кнопки, шлейфи й конектори', 6),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'boards', 'Плати й компоненти', 7),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'damage', 'Рідина, падіння й удари', 8),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'software', 'Програмне забезпечення', 9),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'rugged', 'Захищені смартфони', 10),
  ('50fbf354-aa73-4069-a233-549e5d72c4cb', 'cleaning', 'Профілактичне очищення', 11);

INSERT INTO information_pages (draft) VALUES (
  '{"name":"Ремонт смартфонів, телефонів та інших гаджетів","template":"repair","pathname":"","formId":"a7461b5a-541f-4469-8434-19d14089d396","bodyHtml":""}'::JSONB
);
