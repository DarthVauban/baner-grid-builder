CREATE TABLE search_horoshop_photo_feed_selections (
  selection_id UUID NOT NULL REFERENCES search_horoshop_photo_selections(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES search_horoshop_products(id) ON DELETE CASCADE,
  google BOOLEAN NOT NULL DEFAULT FALSE,
  facebook BOOLEAN NOT NULL DEFAULT FALSE,
  marked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (selection_id, product_id),
  CHECK (google OR facebook)
);

-- Keep the origin after the successfully published photo selection is removed.
ALTER TABLE search_horoshop_feed_operations
  ADD COLUMN photo_selection_id UUID,
  ADD COLUMN photo_selection_owner_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX search_horoshop_feed_photo_origin_idx
  ON search_horoshop_feed_operations (connection_id, generation, photo_selection_id, created_at DESC)
  WHERE photo_selection_id IS NOT NULL;
