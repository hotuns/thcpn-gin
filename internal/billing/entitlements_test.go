package billing

import (
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/testdb"
	"time"
)

func TestEntitlementLifecycle(t *testing.T) {
	db := testdb.Open(t, 65)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	id, owner := uuid.New(), uuid.New()
	must := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	must("INSERT INTO users(id,name,email) VALUES($1,'Owner','test@example.test')", owner)
	must("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)", id, owner)
	must("INSERT INTO workspace_billing_accounts(workspace_id,professional_started_at,professional_expires_at) VALUES($1,now()-interval '1 day',now()+interval '1 day')", id)
	testdb.ApplyAfter(t, db, 65)
	s := NewService(db, Policy{BaseHistoryDays: 90, BaseExportDays: 7, MonthlyDownloadLimitBytes: 100 << 30})
	read := func() Summary {
		t.Helper()
		r, err := s.Summary(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	if r := read(); r.Entitlements["api_read"] != 1 || r.ProRights["api_read"] != 0 {
		t.Fatal(r)
	}
	must("UPDATE workspace_billing_accounts SET professional_expires_at=now() WHERE workspace_id=$1", id)
	must("UPDATE workspace_entitlement_grants SET ends_at=now() WHERE workspace_id=$1", id)
	if r := read(); r.Entitlements["api_read"] != 0 || r.FullHistory {
		t.Fatal(r)
	}
	grant := func(kind, k string, v int) {
		t.Helper()
		if err := s.changeGrant(ctx, id, admin, Grant{Kind: kind, Feature: k, Value: &v, Reason: "独立服务授权测试"}, false); err != nil {
			t.Fatal(err)
		}
	}
	grant("override", "api_read", 0)
	grant("addon", "api_read", 1)
	grant("override", "history_days", 0)
	if r := read(); r.Entitlements["api_read"] != 0 || !r.FullHistory || r.Plan != PlanBase {
		t.Fatal(r)
	}
	hist, err := s.History(ctx, id)
	if err != nil || len(hist.Grants) != 4 {
		t.Fatal(hist, err)
	}
	g := hist.Grants[2]
	if err = s.changeGrant(ctx, uuid.New(), admin, g, true); err == nil {
		t.Fatal("wrong workspace")
	}
	if err = s.changeGrant(ctx, id, admin, g, true); err != nil {
		t.Fatal(err)
	}
	if r := read(); r.Entitlements["api_read"] != 1 || r.Entitlements["original"] != 0 {
		t.Fatal(r)
	}
	grant("addon", "original", 1)
	grant("override", "monthly_download_gb", 2)
	if err = s.ReserveDownload(ctx, ReserveDownloadInput{WorkspaceID: id, SourceType: "media", Bytes: 1024, ObjectKey: "a", IdempotencyKey: "one"}); err != nil {
		t.Fatal(err)
	}
	if r := read(); r.MonthlyDownloadRemainingBytes != 2<<30-1024 {
		t.Fatal(r)
	}
	list, err := s.AdminRiskWorkspaces(ctx, "all")
	if err != nil || len(list) == 0 {
		t.Fatal(list, err)
	}
	ctx = systemsettings.With(ctx, systemsettings.Values{"billing_enabled": 0})
	if r := read(); !r.Unlimited || r.SubscribedPlan != PlanBase || r.Entitlements["processing"] != 1 {
		t.Fatal(r)
	}
	testdb.Apply(t, db, "../../migrations/000066_billing_entitlements.down.sql")
}
func TestProfessionalIndependentAPI(t *testing.T) {
	s := NewService(nil, Policy{})
	now := time.Now()
	end := now.Add(time.Hour)
	r := s.resolve(uuid.New(), &now, &end, 0, 0, now, t.Context(), Rights{"processing": 0, "api_per_minute": 15}, false)
	if r.Entitlements["processing"] != 0 || r.Entitlements["api_read"] != 0 || r.Entitlements["original"] != 1 || r.Entitlements["api_per_minute"] != 15 {
		t.Fatal(r)
	}
}
