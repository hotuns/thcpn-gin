package billing

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/testdb"
)

func TestOpenAPIRightsIndependentOfBilling(t *testing.T) {
	db := testdb.Open(t, 0)
	s := NewService(db, Policy{BaseHistoryDays: 90})
	org, owner, admin := uuid.New(), uuid.New(), testdb.Admin(t, db)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO users(id,name,email) VALUES($1,'Owner','independent-api@example.test')", owner)
	exec("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','API rights',$2)", org, owner)
	check := func(status string, expires *time.Time, proRead int) {
		t.Helper()
		for _, toggle := range []int{0, 1} {
			ctx := systemsettings.With(t.Context(), systemsettings.Values{"billing_enabled": toggle, "pro_api_read": proRead, "billing_api_keys": 5, "api_per_minute": 450})
			access, err := s.OpenAPIAccess(ctx, org)
			if err != nil {
				t.Fatal(err)
			}
			rights, err := s.Effective(ctx, org)
			if err != nil {
				t.Fatal(err)
			}
			summary, err := s.Summary(ctx, org)
			if err != nil {
				t.Fatal(err)
			}
			if access.Status != status || access.APIRead != (status == "active") || access.PerMinute != 450 || access.MaxKeys != 5 {
				t.Fatalf("billing=%d, want %s, got %+v", toggle, status, access)
			}
			if (access.ExpiresAt == nil) != (expires == nil) || (expires != nil && !access.ExpiresAt.Equal(*expires)) {
				t.Fatalf("billing=%d, want expiry %v, got %v", toggle, expires, access.ExpiresAt)
			}
			for _, r := range []Rights{rights, summary.Entitlements} {
				if (r["api_read"] == 1) != access.APIRead || r["api_keys"] != access.MaxKeys || r["api_per_minute"] != access.PerMinute {
					t.Fatalf("billing=%d, summary and authorization disagree: %+v vs %+v", toggle, r, access)
				}
				if toggle == 0 && (r["history_days"] != 0 || r["processing"] != 1) {
					t.Fatal("changed non-API rights with billing disabled")
				}
			}
		}
	}
	check("not_enabled", nil, 1)
	planEnd := time.Now().UTC().Truncate(time.Second).Add(24 * time.Hour)
	exec("INSERT INTO workspace_billing_accounts(workspace_id,professional_started_at,professional_expires_at) VALUES($1,now()-interval '1 day',$2)", org, planEnd)
	check("not_enabled", nil, 0)
	check("active", &planEnd, 1)
	overrideEnd := planEnd.Add(2 * time.Hour)
	exec(`INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,reason,actor_admin_id,ends_at)
	 VALUES($1,'override','api_read',0,'suspension',$2,$3),($1,'addon','api_read',1,'permission',$2,NULL)`, org, admin, overrideEnd)
	check("disabled", &overrideEnd, 1)
	exec("UPDATE workspace_entitlement_grants SET value=1 WHERE workspace_id=$1 AND kind='override'", org)
	check("active", &overrideEnd, 0)
	exec("UPDATE workspace_entitlement_grants SET revoked_at=now() WHERE workspace_id=$1 AND kind='override'", org)
	check("active", nil, 0)
	exec("UPDATE workspace_entitlement_grants SET revoked_at=now() WHERE workspace_id=$1 AND kind='addon'", org)
	exec("UPDATE workspaces SET is_demo_workspace=true WHERE id=$1", org)
	check("not_enabled", nil, 0)
}
