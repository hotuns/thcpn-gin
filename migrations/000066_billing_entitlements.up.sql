CREATE TABLE workspace_entitlement_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('addon','override','legacy')),
 feature text NOT NULL,
 value integer NOT NULL CHECK(value >= 0),
 starts_at timestamptz NOT NULL DEFAULT now(),
 ends_at timestamptz,
 amount_cents bigint NOT NULL DEFAULT 0 CHECK(amount_cents >= 0),
 reference_no text NOT NULL DEFAULT '',
 reason text NOT NULL,
 actor_admin_id uuid REFERENCES system_admins(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,
 revoked_by uuid REFERENCES system_admins(id),
 revoke_reason text,
 CHECK(ends_at IS NULL OR ends_at > starts_at),
 CHECK(kind='legacy' OR actor_admin_id IS NOT NULL)
);
CREATE INDEX workspace_active_entitlements ON workspace_entitlement_grants(workspace_id,feature,starts_at) WHERE revoked_at IS NULL;
INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,starts_at,ends_at,reason)
SELECT workspace_id,'legacy','api_read',1,professional_started_at,professional_expires_at,'原专业版开放 API 权益延续'
FROM workspace_billing_accounts WHERE professional_expires_at > now() AND professional_started_at < professional_expires_at;
