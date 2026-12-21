-- Short-lived copies of desktop review thumbnails. Full-size files remain in
-- the parser until the operator explicitly transfers them to the workspace.
CREATE TABLE search_horoshop_photo_review_previews (
  run_id UUID PRIMARY KEY REFERENCES search_horoshop_photo_runs(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES search_horoshop_photo_parser_devices(id) ON DELETE CASCADE,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
