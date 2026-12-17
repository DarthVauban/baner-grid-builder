CREATE TABLE utm_qr_recent_visits (
  qr_code_id UUID NOT NULL REFERENCES utm_qr_codes(id) ON DELETE CASCADE,
  visitor_key TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (qr_code_id, visitor_key)
);
