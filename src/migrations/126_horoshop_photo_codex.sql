ALTER TABLE search_horoshop_photo_runs ADD COLUMN codex_source JSONB;

CREATE TABLE search_horoshop_photo_mcp_tokens (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL
);
