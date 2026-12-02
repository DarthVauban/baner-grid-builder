CREATE TABLE search_horoshop_product_field_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES search_horoshop_connections(id) ON DELETE CASCADE,
  generation UUID NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  condition TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'queued', 'running', 'completed', 'partial', 'conflict', 'failed')),
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE TABLE search_horoshop_product_field_operation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id UUID NOT NULL REFERENCES search_horoshop_product_field_operations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  article TEXT NOT NULL,
  title TEXT NOT NULL,
  articles JSONB NOT NULL,
  before_value JSONB NOT NULL,
  target_value JSONB NOT NULL,
  observed_value JSONB,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'writing', 'succeeded', 'unchanged', 'failed', 'conflict', 'cancelled')),
  message TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (operation_id, product_id)
);

CREATE INDEX search_horoshop_product_field_queue_idx
  ON search_horoshop_product_field_operations (connection_id, generation, status, created_at);
CREATE INDEX search_horoshop_product_field_history_idx
  ON search_horoshop_product_field_operations (connection_id, generation, created_at DESC);
CREATE INDEX search_horoshop_product_field_items_operation_idx
  ON search_horoshop_product_field_operation_items (operation_id, status);
