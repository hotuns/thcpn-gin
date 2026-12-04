package billing

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/testdb"
)

func TestTrafficIndependentOfCharging(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	s := NewService(db, Policy{MonthlyDownloadLimitBytes: 1024})
	owner, org, other := uuid.New(), uuid.New(), uuid.New()
	must := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	must("INSERT INTO users(id,name,email) VALUES($1,'Traffic','traffic@example.test')", owner)
	must("INSERT INTO users(id,name,email) VALUES($1,'Second','second@example.test')", other)
	must("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','One',$2),($3,'personal','Two',$3)", org, owner, other)
	off := systemsettings.With(ctx, systemsettings.Values{"billing_enabled": 0})
	download := ReserveDownloadInput{WorkspaceID: org, SourceType: "export", ObjectKey: "z", Bytes: 200, IdempotencyKey: "one"}
	for range 2 {
		if err := s.ReserveDownload(off, download); err != nil {
			t.Fatal(err)
		}
	}
	download.IdempotencyKey = "two"
	if err := s.ReserveDownload(ctx, download); err != nil {
		t.Fatal(err)
	}
	must("UPDATE workspace_billing_accounts SET professional_started_at=now()-interval '1 day',professional_expires_at=now()+interval '1 day',traffic_pack_balance_bytes=100 WHERE workspace_id=$1", org)
	download.IdempotencyKey = "paid"
	download.SourceType = "media"
	download.Bytes = 1030
	if err := s.ReserveDownload(ctx, download); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.addImageUsage(ctx, org, ImageUsage{Kind: "thumbnail", Loads: 2, Measured: 50, Estimated: 10, EstimatedLoads: 1}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.addImageUsage(off, org, ImageUsage{Kind: "preview", Loads: 1, Measured: 300}); err != nil {
		t.Fatal(err)
	}
	if err := s.addImageUsage(ctx, org, ImageUsage{Kind: "export", Loads: 1, Measured: 30}); err == nil {
		t.Fatal("invalid source accepted")
	}
	if err := s.addImageUsage(ctx, org, ImageUsage{Kind: "thumbnail", Loads: 1, EstimatedLoads: 2}); err == nil {
		t.Fatal("invalid count accepted")
	}
	summary, err := s.Summary(ctx, org)
	if err != nil || summary.MonthlyDownloadUsedBytes != 1024 || summary.TrafficPackBalanceBytes != 94 {
		t.Fatal(summary, err)
	}
	now := time.Now().In(beijing)
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, beijing)
	rows, err := s.traffic(ctx, start, start.AddDate(0, 0, 1))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]TrafficRow{}
	var empty bool
	for _, r := range rows {
		if r.WorkspaceID == other {
			empty = r.Bytes == 0 && r.Kind == ""
		}
		if r.WorkspaceID == org {
			got[r.Kind] = r
		}
	}
	if !empty || got["export"].Bytes != 400 || got["media"].Bytes != 1030 || got["thumbnail"].Count != 4 || got["thumbnail"].Bytes != 120 || got["thumbnail"].Estimated != 20 || got["preview"].Bytes != 300 {
		t.Fatal(rows)
	}
	must("UPDATE workspace_download_usage SET created_at=$1 WHERE idempotency_key='one'", start.Add(-time.Second))
	rows, err = s.traffic(ctx, start.AddDate(0, 0, -1), start)
	if err != nil {
		t.Fatal(err)
	}
	var total int64
	for _, r := range rows {
		total += r.Bytes
	}
	if total != 200 {
		t.Fatal(rows)
	}
	testdb.Apply(t, db, "../../migrations/000067_workspace_image_usage.down.sql")
	testdb.Apply(t, db, "../../migrations/000067_workspace_image_usage.up.sql")
}
