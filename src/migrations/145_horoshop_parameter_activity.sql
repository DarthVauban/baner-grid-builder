ALTER TABLE search_horoshop_parameter_fills
  ADD COLUMN active_since TIMESTAMPTZ,
  ADD COLUMN elapsed_ms BIGINT NOT NULL DEFAULT 0;

ALTER TABLE search_horoshop_parameter_jobs
  ADD COLUMN activity TEXT;
ALTER TABLE search_horoshop_parameter_jobs
  ADD CONSTRAINT parameter_job_activity CHECK (activity IS NULL OR activity IN ('reading','searching','verifying','saving'));
