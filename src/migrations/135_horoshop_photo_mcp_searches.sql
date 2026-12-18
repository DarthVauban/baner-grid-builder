CREATE TABLE search_horoshop_photo_mcp_searches (
  selection_id UUID PRIMARY KEY REFERENCES search_horoshop_photo_selections(id) ON DELETE CASCADE,
  search_id UUID NOT NULL UNIQUE,
  worker_limit INTEGER NOT NULL CHECK (worker_limit BETWEEN 1 AND 100),
  state JSONB NOT NULL DEFAULT '{}'::JSONB,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
