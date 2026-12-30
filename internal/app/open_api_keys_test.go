package app

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/billing"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/openapiaccess"
	"thcpn-gin/internal/testdb"
)

// Exercise both session-authenticated key management and the public API's
// independent Bearer authentication with billing completely switched off.
func TestWorkspaceOpenAPIWithoutBilling(t *testing.T) {
	db := testdb.Open(t, 0)
	admin := testdb.Admin(t, db)
	manager, viewer, outsider := uuid.New(), uuid.New(), uuid.New()
	org, other := uuid.New(), uuid.New()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []uuid.UUID{manager, viewer, outsider} {
		exec(`INSERT INTO users(id,name,email) VALUES($1,'API test',$2)`, id, id.String()+"@example.test")
	}
	for _, id := range []uuid.UUID{org, other} {
		exec(`INSERT INTO workspaces(id,type,organization_type,name,owner_user_id) VALUES($1,'organization','lab','Open API test',$2)`, id, manager)
		for user, role := range map[uuid.UUID]string{manager: "owner", viewer: "viewer"} {
			exec(`INSERT INTO workspace_members(workspace_id,user_id,role_id,scope_id,template_code)
			 SELECT $1,$2,id,$1,$3 FROM roles WHERE code=$3 AND workspace_id IS NULL LIMIT 1`, id, user, role)
		}
		exec(`INSERT INTO workspace_member_permissions(member_id,permission_id)
		 SELECT wm.id,rp.permission_id FROM workspace_members wm JOIN role_permissions rp ON rp.role_id=wm.role_id WHERE wm.workspace_id=$1`, id)
	}
	cfg := config.Default()
	cfg.Billing.Enabled = false
	cfg.Auth.DevUserHeaderEnabled = true
	router, err := NewRouter(Dependencies{Postgres: db, Config: cfg, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err != nil {
		t.Fatal(err)
	}

	call := func(user uuid.UUID, method, path, body, token string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if user != uuid.Nil {
			req.Header.Set(auth.HeaderUserID, user.String())
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s status = %d, want %d", method, path, w.Code, want)
		}
		if want < 300 && strings.Contains(path, "/api-keys") && !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
			t.Fatal("key response must not be cached")
		}
		return w.Body.String()
	}
	path := func(id uuid.UUID) string { return "/workspaces/" + id.String() + "/api-keys" }
	list := func(id uuid.UUID, status string, n int) (billing.OpenAPIAccess, []openapiaccess.APIKey) {
		t.Helper()
		body := call(manager, "GET", path(id), "", "", 200)
		if strings.Contains(body, "secret") {
			t.Fatal("secret in list response")
		}
		var result struct {
			Workspace uuid.UUID              `json:"workspace_id"`
			Access    billing.OpenAPIAccess  `json:"access"`
			Items     []openapiaccess.APIKey `json:"items"`
		}
		if err := json.Unmarshal([]byte(body), &result); err != nil {
			t.Fatal(err)
		}
		if result.Workspace != id || result.Access.Status != status || result.Access.APIRead != (status == "active") || len(result.Items) != n {
			t.Fatalf("workspace %s access %+v, %d keys, expected %s with %d keys", result.Workspace, result.Access, len(result.Items), status, n)
		}
		return result.Access, result.Items
	}
	const create = `{"name":"Reports"}`
	call(uuid.Nil, "GET", path(org), "", "", 401)
	list(org, "not_enabled", 0)
	call(manager, "POST", path(org), create, "", 403)
	exec(`INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,actor_admin_id,reason,ends_at)
	 SELECT $1,'override',feature,val,$2,'integration test',now()+interval '5 days'
	 FROM (VALUES('api_read',1),('api_per_minute',2),('api_keys',1)) x(feature,val)`, org, admin)
	access, _ := list(org, "active", 0)
	if access.ExpiresAt == nil || access.PerMinute != 2 || access.MaxKeys != 1 {
		t.Fatal("wrong entitlement details", access)
	}
	var key openapiaccess.CreatedAPIKey
	err = json.Unmarshal([]byte(call(manager, "POST", path(org), create, "", 201)), &key)
	if err != nil || key.Secret == "" || key.WorkspaceID != org {
		t.Fatal("no one-time key")
	}
	call(manager, "POST", path(org), create, "", 409)
	for _, id := range []uuid.UUID{viewer, outsider} {
		call(id, "GET", path(org), "", "", 403)
		call(id, "POST", path(org), create, "", 403)
		call(id, "DELETE", path(org)+"/"+key.ID.String(), "", "", 403)
	}
	list(other, "not_enabled", 0)
	call(manager, "POST", path(other), create, "", 403)
	call(manager, "DELETE", path(other)+"/"+key.ID.String(), "", "", 404)
	for _, code := range []int{200, 200, 429} {
		call(uuid.Nil, "GET", "/open/devices", "", key.Secret, code)
	}
	_, keys := list(org, "active", 1)
	if keys[0].RequestsThisMonth != 2 || keys[0].LastUsedAt == nil || keys[0].KeyPrefix == "" || keys[0].KeyPrefix == key.Secret {
		t.Fatal("incorrect usage or unmasked key")
	}

	exec(`UPDATE workspace_entitlement_grants SET starts_at=now()-interval '1 day', ends_at=now()-interval '1 minute' WHERE workspace_id=$1 AND feature='api_read'`, org)
	access, _ = list(org, "expired", 1)
	if access.ExpiresAt == nil {
		t.Fatal("missing expiration")
	}
	call(manager, "POST", path(org), create, "", 403)
	call(uuid.Nil, "GET", "/open/devices", "", key.Secret, 403)
	call(manager, "DELETE", path(org)+"/"+key.ID.String(), "", "", 204)
	_, keys = list(org, "expired", 1)
	if keys[0].RevokedAt == nil || keys[0].RequestsThisMonth != 2 {
		t.Fatal("missing revocation or usage")
	}
	exec(`INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,actor_admin_id,reason) VALUES($1,'addon','api_read',1,$2,'renewal')`, org, admin)
	list(org, "active", 1)
	call(uuid.Nil, "GET", "/open/devices", "", key.Secret, 401)
	call(manager, "POST", path(org), create, "", 201)
	call(manager, "GET", path(org)+"?page_size=101", "", "", 400)
	for _, page := range []string{"1", "2"} {
		body := call(manager, "GET", path(org)+"?page_size=1&page="+page, "", "", 200)
		var result openapiaccess.KeyPage
		if err := json.Unmarshal([]byte(body), &result); err != nil {
			t.Fatal(err)
		}
		if len(result.Items) != 1 || result.Total != 2 || result.ActiveCount != 1 || result.RequestsThisMonth != 2 || (result.Items[0].ID == key.ID) != (page == "2") {
			t.Fatal("pagination leaked or changed workspace totals")
		}
	}
}
