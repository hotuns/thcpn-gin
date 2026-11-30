package wallboard

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"thcpn-gin/internal/testdb"
)

func TestAdminAtlasCanSelectUnassignedDevicesAndIsIsolated(t *testing.T) {
	pool := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, pool)
	s := NewService(pool, nil, nil, nil)
	if err := s.Sync(ctx); err != nil {
		t.Fatal(err)
	}
	assigned, unassigned, workspace, user := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	otherWorkspace, otherDevice := uuid.New(), uuid.New()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO users(id,name,email) VALUES($1,'Owner','owner@example.test')`, []any{user}},
		{`INSERT INTO workspaces(id,name,owner_user_id,type) VALUES($1,'Organization',$2,'personal')`, []any{workspace, user}},
		{`INSERT INTO devices(id,name,device_type) VALUES($1,'Used','gateway'),($2,'Inventory','standalone')`, []any{assigned, unassigned}},
		{`INSERT INTO workspaces(id,name,owner_user_id,type,organization_type) VALUES($1,'Second organization',$2,'organization','lab')`, []any{otherWorkspace, user}},
		{`INSERT INTO devices(id,name,device_type) VALUES($1,'Second gateway','gateway')`, []any{otherDevice}},
		{`INSERT INTO device_assignments(device_id,workspace_id) VALUES ($1,$2),($3,$4)`, []any{assigned, workspace, otherDevice, otherWorkspace}},
	} {
		if _, err := pool.Exec(ctx, q.sql, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	raw, _ := json.Marshal(Config{DeviceIDs: []uuid.UUID{assigned, otherDevice, unassigned}, Presentation: "network-ops"})
	board, err := s.Save(ctx, uuid.Nil, admin, uuid.Nil, "Operations", "atlas-tech", raw)
	if err != nil {
		t.Fatal(err)
	}
	if board.CreatedBy != admin || board.WorkspaceID != nil {
		t.Fatalf("incorrect board owner: %#v", board)
	}
	if _, err = s.Get(ctx, workspace, board.ID); err == nil {
		t.Fatal("workspace read an admin view")
	}
	if err = s.Archive(ctx, workspace, board.ID); err == nil {
		t.Fatal("workspace archived an admin view")
	}
	if _, err = s.Save(ctx, workspace, user, uuid.Nil, "Private", "atlas-tech", raw); err == nil {
		t.Fatal("workspace selected unassigned devices")
	}
	private, err := s.Save(ctx, workspace, user, uuid.Nil, "Private", "atlas-tech", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get(ctx, uuid.Nil, private.ID); err == nil {
		t.Fatal("admin collection included a workspace view")
	}
	if _, err = s.Save(ctx, uuid.Nil, admin, board.ID, "Updated", "atlas-tech", raw); err != nil {
		t.Fatal(err)
	}
	if err = s.Archive(ctx, uuid.Nil, board.ID); err != nil {
		t.Fatal(err)
	}
	views, err := s.List(ctx, uuid.Nil)
	if err != nil || len(views) != 1 || views[0].Status != "archived" {
		t.Fatalf("unexpected admin views: %v %v", views, err)
	}
}
