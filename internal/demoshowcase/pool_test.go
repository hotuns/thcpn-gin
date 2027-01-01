package demoshowcase

import (
	"testing"

	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/testdb"
)

func TestSelectPoolAcrossPagesPreservesExistingReferences(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	svc := NewService(db)
	operator, approver := testdb.Admin(t, db), testdb.Admin(t, db)
	user, workspace, other, otherWorkspace := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	private, existing, outside := uuid.New(), uuid.New(), uuid.New()
	must := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	must(`INSERT INTO users(id,name,username,is_demo) VALUES($1,'A','demo-a',true),($2,'B','demo-b',true)`, user, other)
	must(`INSERT INTO workspaces(id,type,name,owner_user_id,is_demo_workspace)
		VALUES($1,'personal','A',$2,true),($3,'personal','B',$4,true)`, workspace, user, otherWorkspace, other)
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'Private','standalone'),($2,'Existing','standalone'),($3,'Outside','standalone')`, private, existing, outside)
	must(`INSERT INTO devices(name,device_type) SELECT 'Station '||n,'standalone' FROM generate_series(1,221) n`)
	must(`INSERT INTO demo_device_pool(device_id,added_by) SELECT id,$1 FROM devices WHERE id<>$2`, approver, outside)
	must(`INSERT INTO demo_showcase_devices(user_id,workspace_id,device_id,added_by,pool_device_id,demo_name)
		VALUES($1,$2,$3,$4,NULL,'Private alias'),($1,$2,$5,$6,$5,'Pool alias')`, user, workspace, private, operator, existing, approver)
	entry := audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &operator,
		Action: "demo_device.select_pool", ResourceType: "user", ResourceID: &user}
	check := func(id uuid.UUID, want poolSummary) {
		t.Helper()
		if got, err := svc.poolSummary(ctx, id); err != nil || got != want {
			t.Fatalf("summary got %+v, want %+v: %v", got, want, err)
		}
	}
	check(user, poolSummary{Total: 223, Selected: 2})
	bad := entry
	bad.ActorAdminID = audit.UserActorID(uuid.New())
	if _, err := svc.selectPool(ctx, user, bad); err == nil {
		t.Fatal("expected the missing audit actor to roll back the selection")
	}
	check(user, poolSummary{Total: 223, Selected: 2})

	// Both requests may see the whole pool, but each missing device is added once.
	type outcome struct {
		result poolSelectionResult
		err    error
	}
	results := make(chan outcome, 2)
	for range 2 {
		go func() {
			r, err := svc.selectPool(ctx, user, entry)
			results <- outcome{r, err}
		}()
	}
	first, second := <-results, <-results
	if first.err != nil || second.err != nil || first.result.Total != 223 || second.result.Total != 223 || first.result.Added+second.result.Added != 221 {
		t.Fatalf("concurrent selections: %+v %v, %+v %v", first.result, first.err, second.result, second.err)
	}
	check(user, poolSummary{Total: 223, Selected: 223})
	check(other, poolSummary{Total: 223})
	var correct bool
	err := db.QueryRow(ctx, `
		SELECT count(*)=223
			AND count(*) FILTER (WHERE pool_device_id=device_id AND added_by=$2)=222
			AND count(*) FILTER (WHERE device_id=$3 AND pool_device_id IS NULL AND demo_name='Private alias')=1
			AND count(*) FILTER (WHERE device_id=$4 AND demo_name='Pool alias')=1
		FROM demo_showcase_devices WHERE workspace_id=$1`, workspace, approver, private, existing).Scan(&correct)
	if err != nil || !correct {
		t.Fatalf("assignment origin, aliases or selection changed: %v", err)
	}
	must(`INSERT INTO demo_device_pool(device_id,added_by) VALUES($1,$2)`, outside, approver)
	check(user, poolSummary{Total: 224, Selected: 223})
	must(`DELETE FROM demo_device_pool`)
	account, err := svc.Get(ctx, user)
	if err != nil || account.DeviceCount != 1 {
		t.Fatalf("expected only the private assignment to survive withdrawal: %+v, %v", account, err)
	}
	if result, err := svc.selectPool(ctx, user, entry); err != nil || result != (poolSelectionResult{}) {
		t.Fatalf("empty pool: %+v %v", result, err)
	}
}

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
