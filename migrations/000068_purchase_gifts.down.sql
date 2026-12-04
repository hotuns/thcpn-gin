DROP INDEX purchase_gift_expiry;
DROP INDEX purchase_gift_order_unique;
ALTER TABLE workspace_plan_grants DROP COLUMN device_counts, DROP COLUMN gifted_bytes;
