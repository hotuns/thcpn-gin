-- Existing assignments stay private. Only explicit pool selections carry the
-- FK, so withdrawing an approval also revokes selections made under it.
CREATE TABLE demo_device_pool (
    device_id uuid PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    added_by uuid NOT NULL REFERENCES system_admins(id),
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE demo_showcase_devices
    ADD COLUMN demo_name text CHECK (demo_name IS NULL OR char_length(btrim(demo_name)) BETWEEN 1 AND 100),
    ADD COLUMN pool_device_id uuid REFERENCES demo_device_pool(device_id) ON DELETE CASCADE,
    ADD CONSTRAINT demo_pool_matches_device CHECK (pool_device_id IS NULL OR pool_device_id = device_id);

CREATE INDEX demo_showcase_pool_device_idx ON demo_showcase_devices(pool_device_id) WHERE pool_device_id IS NOT NULL;
