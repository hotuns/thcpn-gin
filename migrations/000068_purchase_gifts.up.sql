-- Historical orders retain the original contractual account window.
ALTER TABLE workspace_plan_grants
  ADD COLUMN device_counts jsonb,
  ADD COLUMN gifted_bytes bigint NOT NULL DEFAULT 0 CHECK (gifted_bytes >= 0);
CREATE UNIQUE INDEX purchase_gift_order_unique ON workspace_plan_grants (lower(btrim(reference_no)))
 WHERE device_counts IS NOT NULL;
CREATE INDEX purchase_gift_expiry ON workspace_plan_grants (workspace_id, ends_at DESC)
 WHERE device_counts IS NOT NULL;
