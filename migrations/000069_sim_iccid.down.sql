-- Preserve pre-existing alphanumeric cards during a rollback.
ALTER TABLE devices DROP CONSTRAINT devices_iccid_format,
 ADD CONSTRAINT devices_iccid_format CHECK (iccid IS NULL OR iccid ~ '^[0-9]{19,20}$') NOT VALID;
