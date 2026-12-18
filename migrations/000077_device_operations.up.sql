-- Preserve exact old values. No inferred retirement dates or observation changes.
CREATE TABLE device_status_conversion (
 device_id uuid PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
 old_status text NOT NULL, old_stage text NOT NULL, converted_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO device_status_conversion(device_id,old_status,old_stage)
 SELECT id,status,lifecycle_status FROM devices WHERE status='retired' OR lifecycle_status='retired';
ALTER TABLE devices DROP CONSTRAINT devices_status_check;
UPDATE devices SET status='disabled',lifecycle_status='retired' WHERE status='retired' OR lifecycle_status='retired';
ALTER TABLE devices ADD CONSTRAINT devices_status_check CHECK(status IN ('active','disabled'));
CREATE TABLE device_platform_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 status text NOT NULL, reason text NOT NULL, actor_id uuid NOT NULL REFERENCES system_admins(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_platform_history ON device_platform_events(device_id,created_at);
ALTER TABLE device_lifecycle_events ADD COLUMN admin_id uuid REFERENCES system_admins(id);
ALTER TABLE device_installation_records ADD COLUMN installation_mode text NOT NULL DEFAULT 'vendor' CHECK(installation_mode IN ('vendor','self'));
ALTER TABLE device_observation_starts ALTER COLUMN updated_by DROP NOT NULL, ADD COLUMN claim_user_id uuid REFERENCES users(id), ADD CONSTRAINT observation_editor CHECK(num_nonnulls(updated_by,claim_user_id)=1);
ALTER TABLE device_observation_start_events ALTER COLUMN actor_id DROP NOT NULL, ADD COLUMN claim_user_id uuid REFERENCES users(id), ADD CONSTRAINT observation_actor CHECK(num_nonnulls(actor_id,claim_user_id)=1);
CREATE TABLE device_returns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id uuid NOT NULL REFERENCES devices(id),
 workspace_id uuid REFERENCES workspaces(id), dossier jsonb, profile jsonb, reason text NOT NULL,
 admin_id uuid NOT NULL REFERENCES system_admins(id), returned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_return_history ON device_returns(device_id,returned_at);
ALTER TABLE device_inspection_events
 ADD COLUMN handling text NOT NULL DEFAULT 'pending' CHECK(handling IN ('pending','working','deferred','verifying')),
 ADD COLUMN owner_id uuid REFERENCES system_admins(id), ADD COLUMN due_at timestamptz,
 ADD COLUMN verify_after timestamptz, ADD COLUMN revision integer NOT NULL DEFAULT 0;
UPDATE device_inspection_events SET handling='working',owner_id=acknowledged_by
 WHERE resolved_at IS NULL AND acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL;
ALTER TABLE device_maintenance_records
 ADD COLUMN kind text NOT NULL DEFAULT 'other' CHECK(kind IN ('routine','repair','parts','calibration','relocation','software','other')),
 ADD COLUMN outcome text CHECK(outcome IN ('handled','partial','unresolved')),
 ADD COLUMN engineer_id uuid REFERENCES system_admins(id), ADD COLUMN engineer_name text NOT NULL DEFAULT '',
 ADD COLUMN event_ids uuid[] NOT NULL DEFAULT '{}';
CREATE TABLE device_inspection_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_id uuid NOT NULL REFERENCES device_inspection_events(id),
 action text NOT NULL,actor_id uuid REFERENCES system_admins(id),owner_id uuid REFERENCES system_admins(id),
 note text NOT NULL DEFAULT '',due_at timestamptz,maintenance_id uuid REFERENCES device_maintenance_records(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inspection_event_history ON device_inspection_actions(event_id,created_at);
CREATE INDEX inspection_active_device ON device_inspection_events(device_id,severity) WHERE resolved_at IS NULL;
