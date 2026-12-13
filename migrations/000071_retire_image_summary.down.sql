-- Restore availability only. Publishing and resuming historical jobs are explicit actions.
UPDATE processing_processors SET enabled=true, updated_at=now() WHERE code='image_summary' AND NOT enabled;
