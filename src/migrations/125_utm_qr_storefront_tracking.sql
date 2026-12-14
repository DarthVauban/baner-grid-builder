ALTER TABLE utm_qr_codes
  ADD COLUMN storefront_tracking BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN total_visits BIGINT NOT NULL DEFAULT 0 CHECK (total_visits >= 0);

UPDATE utm_qr_codes
SET total_visits = totals.visit_count
FROM (
  SELECT qr_code_id, SUM(visit_count) AS visit_count
  FROM utm_qr_daily_visits
  GROUP BY qr_code_id
) AS totals
WHERE utm_qr_codes.id = totals.qr_code_id;

DROP TABLE utm_qr_daily_visits;
