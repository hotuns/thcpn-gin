-- Do not silently convert pool access to permanent private assignments.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM demo_device_pool) OR
       EXISTS (SELECT 1 FROM demo_showcase_devices WHERE demo_name IS NOT NULL) THEN
        RAISE EXCEPTION 'Withdraw pool approvals and clear demo aliases before rollback';
    END IF;
END $$;
ALTER TABLE demo_showcase_devices DROP COLUMN pool_device_id, DROP COLUMN demo_name;
DROP TABLE demo_device_pool;
