CREATE TABLE search_horoshop_photo_mcp_oauth_clients (
  id UUID PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  redirect_uris JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE search_horoshop_photo_mcp_oauth_requests (
  id UUID PRIMARY KEY,
  client_id UUID NOT NULL REFERENCES search_horoshop_photo_mcp_oauth_clients(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  state TEXT,
  code_challenge CHAR(43) NOT NULL,
  resource TEXT NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'consumed')),
  code_hash CHAR(64) UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  code_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE search_horoshop_photo_mcp_oauth_grants (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES search_horoshop_photo_mcp_oauth_clients(id) ON DELETE CASCADE,
  resource TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  access_hash CHAR(64) NOT NULL UNIQUE,
  access_expires_at TIMESTAMPTZ NOT NULL,
  refresh_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE search_horoshop_photo_mcp_oauth_refresh_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  grant_id UUID NOT NULL REFERENCES search_horoshop_photo_mcp_oauth_grants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at TIMESTAMPTZ
);

CREATE INDEX search_horoshop_photo_mcp_oauth_grants_user_idx
  ON search_horoshop_photo_mcp_oauth_grants (user_id, refresh_expires_at);
CREATE INDEX search_horoshop_photo_mcp_oauth_refresh_grant_idx
  ON search_horoshop_photo_mcp_oauth_refresh_tokens (grant_id);
CREATE INDEX search_horoshop_photo_mcp_oauth_requests_expiry_idx
  ON search_horoshop_photo_mcp_oauth_requests (expires_at);
