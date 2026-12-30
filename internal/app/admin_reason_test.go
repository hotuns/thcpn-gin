package app

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/testdb"
)

func TestAdministratorReasonsFromJSON(t *testing.T) {
	db := testdb.Open(t, 0)
	admin, org, owner, user, project, site := testdb.Admin(t, db), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users(id,name,email) VALUES($1,'Owner','owner@example.test'),($2,'Member','member@example.test')`, owner, user)
	exec(`INSERT INTO workspaces(id,type,organization_type,name,owner_user_id) VALUES($1,'organization','lab','治理测试',$2)`, org, owner)
	exec(`INSERT INTO projects(id,workspace_id,name,created_by) VALUES($1,$2,'原项目',$3)`, project, org, owner)
	exec(`INSERT INTO sites(id,workspace_id,project_id,name,created_by) VALUES($1,$2,$3,'原样地',$4)`, site, org, project, owner)
	cfg := config.Default()
	cfg.Auth.AdminJWTSecret = "admin-reason-isolated-test-key"
	cfg.Billing.Enabled = false
	router, err := NewRouter(Dependencies{Config: cfg, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), Postgres: db})
	if err != nil {
		t.Fatal(err)
	}
	pair, err := auth.NewTokenManager(cfg.Auth.AdminJWTSecret, time.Hour).Generate(admin)
	if err != nil {
		t.Fatal(err)
	}

	const reason = "科研组「林地」🌳\n数据核对 \"测试\" & 100% / + \\"
	call := func(method, path string, body map[string]any, want int, action string) []byte {
		t.Helper()
		if action != "" {
			body["reason"] = "  " + reason + "  "
		}
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, "/api/v1/admin"+path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		if want != 401 {
			req.Header.Set("Authorization", "Bearer "+pair.AccessToken)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s returned %d, want %d: %s", method, path, w.Code, want, w.Body.String())
		}
		if action != "" {
			var recorded string
			err := db.QueryRow(t.Context(), `SELECT reason FROM audit_logs WHERE actor_admin_id=$1 AND workspace_id=$2 AND action=$3 AND result='success' ORDER BY created_at DESC LIMIT 1`, admin, org, action).Scan(&recorded)
			if err != nil || recorded != reason {
				t.Fatalf("%s audit reason %q, %v", action, recorded, err)
			}
		}
		return w.Body.Bytes()
	}
	base := "/workspaces/" + org.String()
	entitlements := base + "/billing/entitlements"
	grant := map[string]any{"kind": "addon", "feature": "api_read", "value": 1}
	call("POST", entitlements, grant, 401, "")
	call("POST", entitlements, grant, 400, "")
	call("POST", entitlements, grant, 200, "billing.entitlement.grant")
	var id uuid.UUID
	var stored string
	if err := db.QueryRow(t.Context(), "SELECT id,reason FROM workspace_entitlement_grants WHERE workspace_id=$1", org).Scan(&id, &stored); err != nil || stored != reason {
		t.Fatalf("grant reason %q, %v", stored, err)
	}
	call("POST", entitlements+"/"+id.String()+"/revoke", map[string]any{}, 200, "billing.entitlement.revoke")
	if err := db.QueryRow(t.Context(), "SELECT revoke_reason FROM workspace_entitlement_grants WHERE id=$1 AND revoked_at IS NOT NULL", id).Scan(&stored); err != nil || stored != reason {
		t.Fatalf("revocation reason %q, %v", stored, err)
	}
	call("PATCH", "/projects/"+project.String(), map[string]any{"name": "更新项目"}, 200, "project.update")
	call("PATCH", "/sites/"+site.String(), map[string]any{"name": "更新样地"}, 200, "site.update")
	member := call("POST", base+"/members", map[string]any{"user_id": user, "template_code": "viewer", "permission_codes": []string{"workspace.view"}}, 201, "member.add")
	var added struct {
		ID uuid.UUID `json:"id"`
	}
	if err := json.Unmarshal(member, &added); err != nil {
		t.Fatal(err)
	}
	memberPath := base + "/members/" + added.ID.String()
	call("PATCH", memberPath, map[string]any{"template_code": "viewer", "permission_codes": []string{"workspace.view", "device.view"}}, 200, "member.role_update")
	call("DELETE", memberPath, map[string]any{}, 400, "")
	call("DELETE", memberPath, map[string]any{}, 204, "member.remove")
	call("POST", base+"/billing/grants", map[string]any{"source_type": "manual_correction", "duration_months": 1}, 200, "billing.professional.grant")
	call("POST", base+"/billing/traffic-packs", map[string]any{"bytes": 1 << 30}, 200, "billing.traffic_pack.add")
	grantID, invitationID, nextOwner := uuid.New(), uuid.New(), uuid.New()
	exec(`INSERT INTO access_grants(id,workspace_id,subject_id,role_id,scope_type,scope_id,created_by,template_code)
	 SELECT $1,$2,$3,id,'workspace',$2,$4,code FROM roles WHERE code='viewer' AND workspace_id IS NULL LIMIT 1`, grantID, org, user, owner)
	exec(`INSERT INTO invitations(id,workspace_id,invitee_email,role_id,scope_type,scope_id,invited_by,template_code)
	 SELECT $1,$2,'invite@example.test',id,'workspace',$2,$3,code FROM roles WHERE code='viewer' AND workspace_id IS NULL LIMIT 1`, invitationID, org, owner)
	call("DELETE", "/access-grants/"+grantID.String(), map[string]any{}, 200, "share.revoke")
	call("DELETE", "/invitations/"+invitationID.String(), map[string]any{}, 200, "share.revoke")
	exec("INSERT INTO users(id,name,email) VALUES($1,'Next','next@example.test')", nextOwner)
	exec(`INSERT INTO workspace_members(workspace_id,user_id,role_id,scope_id,template_code)
	 SELECT $1,$2,id,$1,code FROM roles WHERE code='viewer' AND workspace_id IS NULL LIMIT 1`, org, nextOwner)
	call("POST", base+"/transfer-owner", map[string]any{"owner_user_id": nextOwner, "confirm_text": "转移 Owner"}, 200, "workspace.owner.transfer")
	call("PATCH", base+"/status", map[string]any{"status": "disabled", "confirm_text": "确认"}, 200, "workspace.status.update")
	var audits int
	if err := db.QueryRow(t.Context(), "SELECT count(*) FROM audit_logs WHERE workspace_id=$1 AND actor_admin_id=$2 AND reason=$3 AND result='success'", org, admin, reason).Scan(&audits); err != nil || audits != 13 {
		t.Fatalf("expected all 13 reasons in audit, got %d: %v", audits, err)
	}
}
