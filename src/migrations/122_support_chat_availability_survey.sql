ALTER TABLE support_chat_sites
  ADD COLUMN availability_survey_questions JSONB;

ALTER TABLE support_chat_messages
  ADD COLUMN availability_survey JSONB;
