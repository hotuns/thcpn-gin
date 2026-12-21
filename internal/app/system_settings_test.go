package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/adminauth"
	"thcpn-gin/internal/assistant"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/testdb"
	"thcpn-gin/internal/tibiot"
)

func TestSystemSettingsAdministratorBoundary(t *testing.T) {
	pool := testdb.Open(t, 0)
	actor := testdb.Admin(t, pool)
	cfg := config.Default()
	svc := systemsettings.New(pool, cfg)
	tokens := auth.NewTokenManager("isolated-settings-test-secret", time.Hour)
	adminService := adminauth.NewService(pool, tokens, time.Hour, 24*time.Hour, cfg.Auth.Password)
	r := gin.New()
	api := r.Group("/api/v1")
	api.Use(settingsMiddleware(svc))
	admin := api.Group("/admin")
	admin.Use(adminauth.Middleware(tokens, adminService))
	registerSystemSettings(api, admin, svc, audit.NewService(pool))
	(&assistant.Service{DB: pool, Settings: svc}).Register(admin, api.Group(""))
	token, err := tokens.Generate(actor)
	if err != nil {
		t.Fatal(err)
	}
	outsider, err := tokens.Generate(uuid.New())
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, path, body, bearer string) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		r.ServeHTTP(w, req)
		return w
	}
	for _, test := range []struct {
		path, token string
		want        int
	}{{"/api/v1/system/policy", "", 200}, {"/api/v1/admin/settings", "", 401}, {"/api/v1/admin/settings", outsider.AccessToken, 401}, {"/api/v1/admin/settings", token.AccessToken, 200}} {
		w := request(http.MethodGet, test.path, "", test.token)
		if w.Code != test.want {
			t.Fatalf("%s got %d: %s", test.path, w.Code, w.Body.String())
		}
	}
	payload := `{"values":{"query_points":37},"reason":"管理员调整单次查询点数"}`
	if w := request(http.MethodPut, "/api/v1/admin/settings", payload, outsider.AccessToken); w.Code != 401 {
		t.Fatalf("outsider wrote settings: %s", w.Body.String())
	}
	if w := request(http.MethodPut, "/api/v1/admin/settings", payload, token.AccessToken); w.Code != 200 {
		t.Fatalf("admin save: %d %s", w.Code, w.Body.String())
	}
	w := request(http.MethodGet, "/api/v1/system/policy", "", "")
	var policy systemsettings.Snapshot
	if err = json.Unmarshal(w.Body.Bytes(), &policy); err != nil || policy.Values["query_points"] != 37 {
		t.Fatalf("public policy not updated: %s %v", w.Body.String(), err)
	}
	if w = request(http.MethodPut, "/api/v1/admin/settings", `{"values":{"query_points":2.5},"reason":"不接受非整数配置值"}`, token.AccessToken); w.Code != 400 {
		t.Fatalf("fraction accepted: %s", w.Body.String())
	}
	urlPayload := `{"public_base_url":"https://ieswatch.com/","reason":"管理员更新平台访问地址"}`
	if w = request(http.MethodPut, "/api/v1/admin/settings", urlPayload, outsider.AccessToken); w.Code != 401 {
		t.Fatalf("outsider changed deployment URL: %s", w.Body.String())
	}
	if w = request(http.MethodPut, "/api/v1/admin/settings", urlPayload, token.AccessToken); w.Code != 200 {
		t.Fatalf("URL-only update failed: %d %s", w.Code, w.Body.String())
	}
	w = request(http.MethodGet, "/api/v1/system/policy", "", "")
	if err = json.Unmarshal(w.Body.Bytes(), &policy); err != nil || policy.PublicBaseURL != "https://ieswatch.com" || policy.Values["query_points"] != 37 {
		t.Fatalf("public URL not updated or numeric settings lost: %s %v", w.Body.String(), err)
	}
	for _, invalid := range []string{`{"public_base_url":42,"reason":"不允许数值访问地址"}`, `{"public_base_url":"https://site.example/admin","reason":"不允许路径作为地址"}`, `{"public_base_url":"https://site.example","reason":"短"}`} {
		if w = request(http.MethodPut, "/api/v1/admin/settings", invalid, token.AccessToken); w.Code != 400 {
			t.Fatalf("invalid URL update accepted: %d %s", w.Code, w.Body.String())
		}
	}
	if w = request(http.MethodPut, "/api/v1/admin/settings", `{"public_base_url":"","reason":"清除保存的平台地址"}`, token.AccessToken); w.Code != 200 {
		t.Fatalf("URL reset failed: %d %s", w.Code, w.Body.String())
	}
	w = request(http.MethodGet, "/api/v1/system/policy", "", "")
	if err = json.Unmarshal(w.Body.Bytes(), &policy); err != nil || policy.PublicBaseURL != "" {
		t.Fatalf("public address not reset to unconfigured state: %s %v", w.Body.String(), err)
	}
	t.Run("assistant credentials and usage are admin only", func(t *testing.T) {
		const path = "/api/v1/admin/settings/assistant"
		const config = `{"endpoint":"https://model.example/v1","model":"chat-test","api_key":"assistant-example-test-key","enabled":true,"monthly_limit":25}`
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			if response := request(method, path, config, outsider.AccessToken); response.Code != 401 {
				t.Fatal("unauthorized settings access", method, response.Code)
			}
		}
		if response := request("GET", path+"/usage", "", outsider.AccessToken); response.Code != 401 {
			t.Fatal("unauthorized usage access")
		}
		for _, op := range []struct{ method, route, body string }{
			{"PUT", path, config}, {"GET", path, ""}, {"GET", path + "/usage", ""}, {"GET", "/api/v1/system/policy", ""}, {"GET", "/api/v1/admin/settings/history", ""}, {"DELETE", path, ""},
		} {
			response := request(op.method, op.route, op.body, token.AccessToken)
			if response.Code != 200 || strings.Contains(response.Body.String(), "assistant-example-test-key") {
				t.Fatal("configuration response failure", op.route, response.Code)
			}
			if op.method == "PUT" && !strings.Contains(response.Body.String(), `"configured":true`) {
				t.Fatal("missing configured flag")
			}
		}
	})
	t.Run("SIM credentials are admin only and write only", func(t *testing.T) {
		const path = "/api/v1/admin/settings/tibiot"
		const secret = "example-credential"
		const user = "sim-account"
		digest := tibiot.PasswordDigest(secret)
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			if r := request(method, path, "{}", outsider.AccessToken); r.Code != 401 {
				t.Fatal(method, r.Code)
			}
		}
		call := func(method, body string, want int) string {
			t.Helper()
			r := request(method, path, body, token.AccessToken)
			response := r.Body.String()
			if r.Code != want || strings.Contains(response, secret) || strings.Contains(response, digest) {
				t.Fatalf("unexpected response or leaked secret: %s %d", method, r.Code)
			}
			return response
		}
		if !strings.Contains(call("GET", "", 200), `"configured":false`) {
			t.Fatal("expected empty settings")
		}
		call("PUT", `{"username":"sim-account","password":"example-credential"}`, 200)
		if !strings.Contains(call("GET", "", 200), `"configured":true`) {
			t.Fatal("not saved")
		}
		call("PUT", `{"username":"other","password":""}`, 400)
		name, got, e := svc.SIMCredentials(t.Context())
		if e != nil || name != user || got != digest {
			t.Fatal("unexpected signing credentials", e)
		}
		var encrypted []byte
		if err := pool.QueryRow(t.Context(), "SELECT tibiot_secret FROM system_settings").Scan(&encrypted); err != nil || len(encrypted) == 0 || strings.Contains(string(encrypted), secret) || strings.Contains(string(encrypted), digest) {
			t.Fatal("secret not protected")
		}
		for _, url := range []string{"/api/v1/system/policy", "/api/v1/admin/settings", "/api/v1/admin/settings/history"} {
			data := request("GET", url, "", token.AccessToken).Body.String()
			if strings.Contains(data, user) || strings.Contains(data, secret) || strings.Contains(data, digest) {
				t.Fatal("configuration leaked", url)
			}
		}
		call("PUT", `{"username":"replaced","password":"new-secret"}`, 200)
		if name, got, e = svc.SIMCredentials(t.Context()); e != nil || name != "replaced" || got != tibiot.PasswordDigest("new-secret") {
			t.Fatal("rotation failed", e)
		}
		call("DELETE", "", 200)
		if name, got, e = svc.SIMCredentials(t.Context()); e != nil || name != "" || got != "" {
			t.Fatal("clear failed", e)
		}
		var count int
		if err := pool.QueryRow(t.Context(), `SELECT count(*) FROM audit_logs WHERE action='system.settings.tibiot' AND reason IN ('更新物联卡接口凭据','清除物联卡接口凭据')`).Scan(&count); err != nil || count != 3 {
			t.Fatal("audit", count, err)
		}
		testdb.Apply(t, pool, "../../migrations/000070_tibiot_settings.down.sql")
		testdb.Apply(t, pool, "../../migrations/000070_tibiot_settings.up.sql")
	})

}
