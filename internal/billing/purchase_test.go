package billing

import (
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/testdb"
)

func TestPurchaseGiftLifecycle(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	owner, id := uuid.New(), uuid.New()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO users(id,name,email) VALUES($1,'Buyer','gift@example.test')", owner)
	exec("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Buyer',$2)", id, owner)
	s := NewService(db, Policy{BaseHistoryDays: 90, BaseExportDays: 7, MonthlyDownloadLimitBytes: 100 << 30, ProfessionalDefaultMonths: 12})
	today := time.Now().In(beijing)
	order := GrantProfessionalInput{SourceType: "device_order", ReferenceNo: "Order-1", Reason: "purchase gift", PurchaseDate: today.AddDate(0, 0, -60).Format(time.DateOnly), DeviceCounts: Rights{"standard": 2, "camera": 1, "gateway": 1, "carbon": 1}}
	grant := func(in GrantProfessionalInput) Summary {
		t.Helper()
		r, e := s.GrantProfessional(ctx, id, admin, in)
		if e != nil {
			t.Fatal(e)
		}
		return r
	}
	check := func() Summary {
		t.Helper()
		r, e := s.Summary(ctx, id)
		if e != nil {
			t.Fatal(e)
		}
		return r
	}
	for _, change := range []func(*GrantProfessionalInput){
		func(i *GrantProfessionalInput) { i.DeviceCounts = nil },
		func(i *GrantProfessionalInput) { i.DeviceCounts = Rights{"other": 1} },
		func(i *GrantProfessionalInput) { i.PurchaseDate = today.AddDate(0, 0, 1).Format(time.DateOnly) },
		func(i *GrantProfessionalInput) { i.PurchaseDate = today.AddDate(-2, 0, 0).Format(time.DateOnly) },
		func(i *GrantProfessionalInput) { i.ExpectedGiftBytes = new(int64) },
	} {
		bad := order
		change(&bad)
		if _, e := s.GrantProfessional(ctx, id, admin, bad); e == nil {
			t.Fatal("invalid purchase accepted")
		}
	}
	r := grant(order)
	if !r.GiftOnly || r.MonthlyDownloadLimitBytes != 0 || r.TrafficPackBalanceBytes != 210<<30 || !r.FullHistory {
		t.Fatalf("first gift %+v", r)
	}
	order.ReferenceNo = " order-1 "
	if _, e := s.GrantProfessional(ctx, id, admin, order); e == nil {
		t.Fatal("duplicate")
	}
	order.ReferenceNo = "Order-2"
	order.DeviceCounts = Rights{"gateway": 1}
	order.PurchaseDate = today.AddDate(0, 0, -30).Format(time.DateOnly)
	start, _ := time.ParseInLocation(time.DateOnly, order.PurchaseDate, beijing)
	r, err := s.GrantProfessional(systemsettings.With(ctx, systemsettings.Values{"gift_gateway_gb": 30}), id, admin, order)
	if err != nil || !r.ProfessionalExpiresAt.Equal(start.AddDate(1, 0, 0)) || r.TrafficPackBalanceBytes != 240<<30 {
		t.Fatalf("second gift %+v %v", r, err)
	}
	rights, err := s.Effective(ctx, id)
	if err != nil || rights["monthly_download_gb"] != 0 || rights["batch_export"] != 1 {
		t.Fatal(rights, err)
	}
	rows, err := s.AdminRiskWorkspaces(ctx, "all")
	if err != nil || !slices.ContainsFunc(rows, func(row RiskWorkspace) bool { return row.WorkspaceID == id && row.Summary.GiftOnly }) {
		t.Fatal(rows, err)
	}
	h, err := s.History(ctx, id)
	if err != nil || len(h.PlanGrants) != 2 || len(h.TrafficPackGrants) != 2 || h.PlanGrants[0].GiftedBytes != 30<<30 {
		t.Fatal(h, err)
	}
	d := ReserveDownloadInput{WorkspaceID: id, SourceType: "export", ObjectKey: "file", Bytes: 241 << 30, IdempotencyKey: "gift"}
	if s.ReserveDownload(ctx, d) == nil {
		t.Fatal("free export loophole")
	}
	d.Bytes = 1 << 30
	for range 2 {
		if e := s.ReserveDownload(ctx, d); e != nil {
			t.Fatal(e)
		}
	}
	if check().TrafficPackBalanceBytes != 239<<30 {
		t.Fatal("wrong debit")
	}
	paid := GrantProfessionalInput{SourceType: "service_contract", Reason: "contract", DurationMonths: 1, ReferenceNo: "C1"}
	r = grant(paid)
	if r.GiftOnly || r.MonthlyDownloadLimitBytes != 100<<30 || !r.ProfessionalExpiresAt.Equal(*r.GiftExpiresAt) {
		t.Fatal(r)
	}
	paid.ReferenceNo = "C2"
	next := grant(paid)
	if !next.PaidExpiresAt.Equal(r.PaidExpiresAt.UTC().AddDate(0, 1, 0)) {
		t.Fatal("renewal")
	}
	d.SourceType = "media"
	d.IdempotencyKey = "paid"
	if e := s.ReserveDownload(ctx, d); e != nil {
		t.Fatal(e)
	}
	if r = check(); r.TrafficPackBalanceBytes != 239<<30 || r.MonthlyDownloadUsedBytes != 1<<30 {
		t.Fatal(r)
	}
	exec("UPDATE workspace_billing_accounts SET professional_started_at=now()-interval '2 days',professional_expires_at=now()-interval '1 day' WHERE workspace_id=$1", id)
	if r = check(); !r.GiftOnly || r.MonthlyDownloadLimitBytes != 0 {
		t.Fatal(r)
	}
	exec("UPDATE workspace_plan_grants SET starts_at=now()-interval '2 years',ends_at=now()-interval '1 year' WHERE device_counts IS NOT NULL")
	if r = check(); r.SubscribedPlan != PlanBase || r.TrafficPackBalanceBytes != 239<<30 {
		t.Fatal(r)
	}
	testdb.Apply(t, db, "../../migrations/000068_purchase_gifts.down.sql")
	testdb.Apply(t, db, "../../migrations/000068_purchase_gifts.up.sql")
}

func TestGiftIndependentQuota(t *testing.T) {
	s := NewService(nil, Policy{MonthlyDownloadLimitBytes: 100 << 30})
	for _, tc := range []struct {
		grants Rights
		gb     int
	}{
		{nil, 0}, {Rights{"original": 1}, 100}, {Rights{"batch_export": 1}, 100}, {Rights{"processing": 1}, 100}, {Rights{"monthly_download_gb": 5}, 5}, {Rights{"api_read": 1}, 0},
	} {
		r, n := s.planRights(t.Context(), false, true, false, tc.grants)
		if n != int64(tc.gb)<<30 || r["monthly_download_gb"] != tc.gb {
			t.Fatal(tc, r, n)
		}
	}
}
