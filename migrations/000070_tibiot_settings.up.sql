ALTER TABLE system_settings
  ADD COLUMN tibiot_username text,
  ADD COLUMN tibiot_secret bytea,
  ADD CONSTRAINT tibiot_account_complete CHECK ((tibiot_username IS NULL) = (tibiot_secret IS NULL));
