CREATE TABLE utm_qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  request_id UUID NOT NULL,
  title VARCHAR(120) NOT NULL,
  destination_url TEXT NOT NULL,
  tracking_origin TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, request_id)
);

CREATE INDEX utm_qr_codes_owner_created_idx
  ON utm_qr_codes(owner_id, created_at DESC, id DESC);

CREATE TABLE utm_qr_daily_visits (
  qr_code_id UUID NOT NULL REFERENCES utm_qr_codes(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  visit_count BIGINT NOT NULL CHECK (visit_count > 0),
  PRIMARY KEY (qr_code_id, day)
);
