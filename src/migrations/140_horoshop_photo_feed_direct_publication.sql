-- Existing photo-linked operations require successful photo publication.
ALTER TABLE search_horoshop_feed_operations
  ADD COLUMN photo_requires_published BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE search_horoshop_feed_operations SET photo_requires_published = TRUE
WHERE photo_selection_id IS NOT NULL;
