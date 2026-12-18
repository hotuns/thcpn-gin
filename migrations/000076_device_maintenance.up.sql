CREATE TABLE device_maintenance_records (
    id uuid PRIMARY KEY,
    device_id uuid NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
    maintained_at timestamptz NOT NULL,
    content text NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 4000),
    recorded_by uuid NOT NULL REFERENCES system_admins(id),
    recorder_name text NOT NULL,
    image_keys text[] NOT NULL DEFAULT '{}' CHECK (cardinality(image_keys) <= 9),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX device_maintenance_records_history_idx
    ON device_maintenance_records (device_id, maintained_at DESC, created_at DESC, id DESC);
