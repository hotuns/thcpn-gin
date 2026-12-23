-- One optional set of editor overrides per source mapping. No sensor instances,
-- historical rewrites, or copies of the device's commands and readings.
CREATE TABLE thcpn_config_metadata (
    source_ref_id uuid PRIMARY KEY REFERENCES device_source_refs(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN thcpn_config_metadata.fields IS 'Platform-only overrides indexed by the original THCPN telemetry key.';
