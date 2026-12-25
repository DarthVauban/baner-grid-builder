ALTER TABLE search_horoshop_parameter_operations
  ADD COLUMN delivery TEXT,
  ADD COLUMN checked_at TIMESTAMPTZ;

ALTER TABLE search_horoshop_parameter_operations
  ADD CONSTRAINT parameter_delivery_check CHECK (delivery IS NULL OR delivery IN ('sent','timeout','rate_limited','unknown'));

CREATE INDEX search_horoshop_parameter_pending_check
  ON search_horoshop_parameter_operations (connection_id, generation, finished_at)
  WHERE delivery IS NOT NULL AND checked_at IS NULL;

-- Explicit API reads supplement the synchronized catalog until the next full sync.
CREATE TABLE search_horoshop_parameter_reads (
  connection_id UUID NOT NULL REFERENCES search_horoshop_connections(id) ON DELETE CASCADE,
  generation UUID NOT NULL,
  sku TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  PRIMARY KEY (connection_id, generation, sku)
);
