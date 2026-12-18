-- Refuse a destructive rollback after newly recorded operational history.
DO $$ BEGIN
 IF EXISTS(SELECT FROM device_inspection_actions) OR EXISTS(SELECT FROM device_platform_events)
 OR EXISTS(SELECT FROM device_returns) OR EXISTS(SELECT FROM device_lifecycle_events WHERE admin_id IS NOT NULL)
 OR EXISTS(SELECT FROM device_installation_records WHERE installation_mode='self')
 OR EXISTS(SELECT FROM device_observation_start_events WHERE claim_user_id IS NOT NULL)
 OR EXISTS(SELECT FROM device_maintenance_records WHERE outcome IS NOT NULL OR engineer_id IS NOT NULL) THEN
 RAISE EXCEPTION 'New operations history exists. Archive and reconcile before downgrading.';
 END IF;
END $$;
DROP TABLE device_inspection_actions;
DROP INDEX inspection_active_device;
ALTER TABLE device_inspection_events DROP COLUMN handling,DROP COLUMN owner_id,DROP COLUMN due_at,DROP COLUMN verify_after,DROP COLUMN revision;
ALTER TABLE device_maintenance_records DROP COLUMN kind,DROP COLUMN outcome,DROP COLUMN engineer_id,DROP COLUMN engineer_name,DROP COLUMN event_ids;
DROP TABLE device_returns;
ALTER TABLE device_observation_start_events DROP COLUMN claim_user_id,ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE device_observation_starts DROP COLUMN claim_user_id,ALTER COLUMN updated_by SET NOT NULL;
ALTER TABLE device_installation_records DROP COLUMN installation_mode;
ALTER TABLE device_lifecycle_events DROP COLUMN admin_id;
DROP TABLE device_platform_events;
ALTER TABLE devices DROP CONSTRAINT devices_status_check;
ALTER TABLE devices ADD CONSTRAINT devices_status_check CHECK(status IN ('active','disabled','retired'));
UPDATE devices d SET status=c.old_status,lifecycle_status=c.old_stage FROM device_status_conversion c WHERE c.device_id=d.id AND d.status='disabled' AND d.lifecycle_status='retired';
DROP TABLE device_status_conversion;
