package demoshowcase

import (
	"testing"

	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/testdb"
)

func TestDemoPoolUpgradeKeepsPrivateDevicesAndIsolatesSelections(t *testing.T) {
	db := testdb.Open(t, 81)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	must := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	one, two, w1, w2, station, hidden := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	must(`INSERT INTO users(id,name,username,is_demo) VALUES($1,'First','demo-first',true),($2,'Second','demo-second',true)`, one, two)
	must(`INSERT INTO workspaces(id,type,name,owner_user_id,is_demo_workspace) VALUES($1,'personal','One',$2,true),($3,'personal','Two',$4,true)`, w1, one, w2, two)
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'Real station','standalone'),($2,'Private','standalone')`, station, hidden)
	project := uuid.New()
	must(`INSERT INTO projects(id,workspace_id,name,created_by) VALUES($1,$2,'Demo site',$3)`, project, w1, one)
	must(`INSERT INTO demo_showcase_devices(user_id,workspace_id,device_id,added_by,project_id) VALUES($1,$2,$3,$4,$5)`, one, w1, station, admin, project)
	checkOld := func() {
		t.Helper()
		var found bool
		if err := db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM demo_showcase_devices WHERE user_id=$1 AND workspace_id=$2 AND device_id=$3 AND added_by=$4 AND project_id=$5)`, one, w1, station, admin, project).Scan(&found); err != nil || !found {
			t.Fatalf("lost private selection: %v", err)
		}
	}
	testdb.ApplyRange(t, db, 81, 82)
	checkOld()
	testdb.Apply(t, db, "../../migrations/000082_demo_device_pool.down.sql")
	checkOld()
	testdb.ApplyAfter(t, db, 81)
	svc := NewService(db)
	list := func(user, workspace uuid.UUID, want int) []PoolDevice {
		t.Helper()
		rows, count, err := svc.catalog(ctx, false, user, workspace, catalogFilter{limit: 20, scope: "all"})
		if err != nil || count != want || len(rows) != want {
			t.Fatalf("catalog want %d: %+v, %v", want, rows, err)
		}
		return rows
	}
	if item := list(one, w1, 1)[0]; item.InPool || item.FromPool || !item.Selected {
		t.Fatal("legacy assignment was shared")
	}
	list(two, w2, 0)
	if _, _, err := svc.catalog(ctx, false, one, w2, catalogFilter{}); apperr.KindOf(err) != apperr.KindPermissionDenied {
		t.Fatalf("wrong workspace: %v", err)
	}
	change := func(asAdmin, add bool, actor, workspace uuid.UUID) error {
		input := audit.RecordInput{ActorType: audit.ActorUser, ActorID: &actor, WorkspaceID: &workspace}
		if asAdmin {
			input = audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &actor}
		}
		return svc.changePool(ctx, asAdmin, add, actor, workspace, station, input)
	}
	if err := change(true, true, admin, uuid.Nil); err != nil {
		t.Fatal(err)
	}
	if err := change(false, true, one, w1); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("private selection converted", err)
	}
	if err := change(false, true, one, w2); apperr.KindOf(err) != apperr.KindPermissionDenied {
		t.Fatal("cross-account selection", err)
	}
	if err := change(false, true, two, w2); err != nil {
		t.Fatal(err)
	}
	must(`UPDATE demo_showcase_devices SET demo_name=CASE WHEN user_id=$1 THEN 'Sales A' ELSE 'Sales B' END`, one)
	if a, b := list(one, w1, 1)[0], list(two, w2, 1)[0]; a.DemoName != "Sales A" || b.DemoName != "Sales B" || b.SelectionCount != nil || !b.FromPool || a.FromPool {
		t.Fatalf("aliases or sources leaked: %+v %+v", a, b)
	}
	rows, count, err := svc.catalog(ctx, true, admin, uuid.Nil, catalogFilter{scope: "pool", limit: 20})
	if err != nil || count != 1 || len(rows) != 1 || rows[0].SelectionCount == nil || *rows[0].SelectionCount != 1 {
		t.Fatalf("wrong pool count: %v %+v", err, rows)
	}
	if err := change(true, false, admin, uuid.Nil); err != nil {
		t.Fatal(err)
	}
	checkOld()
	if item := list(one, w1, 1)[0]; item.DemoName != "Sales A" || item.InPool {
		t.Fatal("lost private alias")
	}
	list(two, w2, 0)
	if err := change(false, true, two, w2); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("reselected withdrawn device", err)
	}
	var entries int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action IN ('demo_pool.add','demo_device.select','demo_pool.withdraw')`, station).Scan(&entries); err != nil || entries != 3 {
		t.Fatalf("audit %d: %v", entries, err)
	}
}
