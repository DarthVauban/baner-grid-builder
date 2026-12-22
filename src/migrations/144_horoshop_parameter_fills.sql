CREATE TABLE search_horoshop_parameter_fills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES search_horoshop_connections(id) ON DELETE CASCADE,
  generation UUID NOT NULL,
  selection_id UUID NOT NULL REFERENCES search_horoshop_selections(id) ON DELETE CASCADE,
  selection_revision INTEGER NOT NULL,
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  worker_limit INTEGER NOT NULL CHECK (worker_limit BETWEEN 1 AND 10),
  status TEXT NOT NULL CHECK (status IN ('running','paused','finished')),
  review_revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, generation, selection_id, selection_revision)
);

CREATE TABLE search_horoshop_parameter_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fill_id UUID NOT NULL REFERENCES search_horoshop_parameter_fills(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  product_id UUID NOT NULL,
  target JSONB NOT NULL,
  worker INTEGER CHECK (worker BETWEEN 1 AND 10),
  claim_id UUID,
  claim_fields JSONB,
  last_issue TEXT,
  lease_until TIMESTAMPTZ,
  report JSONB,
  UNIQUE (fill_id, position),
  UNIQUE (fill_id, worker),
  UNIQUE (claim_id)
);
CREATE INDEX search_horoshop_parameter_jobs_product ON search_horoshop_parameter_jobs(product_id, lease_until);
ALTER TABLE search_horoshop_parameter_operations
  ADD COLUMN fill_id UUID REFERENCES search_horoshop_parameter_fills(id) ON DELETE SET NULL,
  ADD COLUMN review_revision INTEGER;
CREATE INDEX search_horoshop_parameter_operations_fill ON search_horoshop_parameter_operations(fill_id);
