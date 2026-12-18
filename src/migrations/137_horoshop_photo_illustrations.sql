CREATE TABLE search_horoshop_photo_illustrations (
  run_id UUID PRIMARY KEY REFERENCES search_horoshop_photo_runs(id) ON DELETE CASCADE,
  selection_id UUID NOT NULL REFERENCES search_horoshop_photo_selections(id) ON DELETE CASCADE,
  id UUID NOT NULL UNIQUE,
  reference_image BYTEA NOT NULL,
  generated_image BYTEA
);

CREATE INDEX search_horoshop_photo_illustrations_selection_idx
  ON search_horoshop_photo_illustrations (selection_id);
