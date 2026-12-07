ALTER TABLE devices DROP CONSTRAINT devices_iccid_format,
 ADD CONSTRAINT devices_iccid_format CHECK (iccid IS NULL OR iccid ~ '^[0-9A-F]{19,20}$');
