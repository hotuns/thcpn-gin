package assistant

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/permission"
	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/testdb"
)

func TestConversationHistory(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	alice, bob, one, two := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	exec(`INSERT INTO users(id,name,email) VALUES ($1,'Alice','a@example.com'),($2,'Bob','b@example.com')`, alice, bob)
	exec(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','One',$2),($3,'personal','Two',$4)`, one, alice, two, bob)
	for _, member := range [][2]uuid.UUID{{one, alice}, {one, bob}, {two, alice}} {
		exec(`INSERT INTO workspace_members(workspace_id,user_id,role_id,scope_id,template_code) SELECT $1,$2,id,$1,'owner' FROM roles WHERE code='owner' AND workspace_id IS NULL LIMIT 1`, member[0], member[1])
	}
	exec(`INSERT INTO workspace_member_permissions(member_id,permission_id) SELECT wm.id,rp.permission_id FROM workspace_members wm JOIN role_permissions rp ON rp.role_id=wm.role_id WHERE wm.workspace_id IN ($1,$2)`, one, two)
	svc := Service{DB: db, Permissions: permission.NewChecker(sqlc.New(db))}
	q := Question{Text: "空气温度", DeviceID: uuid.New(), Node: "3", History: []Turn{{Question: "should-not-store"}}}
	item, err := svc.saveTurn(ctx, alice, one, q, "原始回答")
	if err != nil {
		t.Fatal(err)
	}
	id := "/" + item.ID.String()
	request := func(user, org uuid.UUID, method, path, body string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		router := gin.New()
		router.Use(func(c *gin.Context) { auth.SetActorContext(c, auth.Actor{UserID: user}) })
		svc.Register(router.Group("/admin"), router.Group(""))
		req := httptest.NewRequest(method, "/workspaces/"+org.String()+"/assistant/conversations"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(w, req)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	for _, owner := range [][2]uuid.UUID{{bob, one}, {alice, two}} {
		u, o := owner[0], owner[1]
		if body := request(u, o, "GET", "", "", 200); strings.Contains(body, "空气温度") || !strings.Contains(body, `"items":[]`) {
			t.Fatal(body)
		}
		request(u, o, "GET", id, "", 404)
		request(u, o, "PATCH", id, `{"title":"not mine","revision":1}`, 409)
		request(u, o, "DELETE", id+"?revision=1", "", 409)
		if _, e := svc.Ask(ctx, auth.Actor{UserID: u}, o, Question{Text: "test", ConversationID: item.ID, Revision: 1}); apperr.KindOf(e) != apperr.KindNotFound {
			t.Fatal(e)
		}
	}
	request(uuid.New(), one, "GET", id, "", 403)
	body := request(alice, one, "GET", id, "", 200)
	if !strings.Contains(body, q.DeviceID.String()) || !strings.Contains(body, "原始回答") || strings.Contains(body, "should-not-store") {
		t.Fatal(body)
	}
	request(alice, one, "PATCH", id, `{"title":" ","revision":1}`, 400)
	request(alice, one, "PATCH", id, `{"title":"北京 Sensor","revision":1}`, 200)
	if !strings.Contains(request(alice, one, "GET", "?search=sensor", "", 200), "北京 Sensor") {
		t.Fatal("title search")
	}
	request(alice, one, "DELETE", id+"?revision=1", "", 409)
	q.ConversationID = item.ID
	q.Revision = 1
	if _, e := svc.saveTurn(ctx, alice, one, q, "stale"); apperr.KindOf(e) != apperr.KindConflict {
		t.Fatal(e)
	}
	for i := 2; i <= 22; i++ {
		q.Revision = i
		q.Text = fmt.Sprintf("q%d", i)
		if _, err := svc.saveTurn(ctx, alice, one, q, "a"); err != nil {
			t.Fatal(err)
		}
	}
	q.Revision = 23
	recent, err := svc.recent(ctx, alice, one, q)
	if err != nil || len(recent) != 4 || recent[0].Question != "q19" || recent[3].Question != "q22" {
		t.Fatalf("recent: %+v %v", recent, err)
	}
	var got transcript
	if err = json.Unmarshal([]byte(request(alice, one, "GET", id, "", 200)), &got); err != nil || !got.HasMore || len(got.Turns) != 20 || got.Turns[0].Revision != 4 {
		t.Fatalf("pagination: %+v %v", got, err)
	}
	if err = json.Unmarshal([]byte(request(alice, one, "GET", id+"?before=4", "", 200)), &got); err != nil || got.HasMore || len(got.Turns) != 2 || got.Turns[0].Revision != 1 {
		t.Fatalf("earlier: %+v %v", got, err)
	}
	// Use a fake provider, not a real API. A follow-up must only send the
	// last four stored turns, even if the client supplies a different history.
	cfg := config.Default()
	cfg.Auth.AdminJWTSecret = "history-test-only"
	svc.Settings = systemsettings.New(db, cfg)
	svc.Devices = device.NewService(db)
	_, err = svc.Settings.SaveAssistant(ctx, systemsettings.AssistantInput{
		AssistantSettings: systemsettings.AssistantSettings{Enabled: true, Model: "model", Endpoint: "https://model.example/v1"}, APIKey: "fake-key",
	}, false, systemsettings.Actor{ID: testdb.Admin(t, db)})
	if err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.Use(func(c *gin.Context) { auth.SetActorContext(c, auth.Actor{UserID: alice}) })
	svc.Register(router.Group("/admin"), router.Group(""))
	calls := 0
	svc.client = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		var payload struct {
			Messages []message `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || len(payload.Messages) != 10 || payload.Messages[1].Content != "q19" || payload.Messages[7].Content != "q22" || strings.Contains(encode(payload), "should-not-store") {
			t.Fatal("unexpected model history", err)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"role":"assistant","content":"confirmed"}}]}`))}, nil
	})}
	for _, status := range []int{200, 409} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("POST", "/workspaces/"+one.String()+"/assistant", strings.NewReader(encode(q))))
		if w.Code != status {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	if calls != 1 {
		t.Fatal("stale request reached provider")
	}
	q.Revision = 24
	request(alice, one, "DELETE", id+"?revision=24", "", 200)
	if _, err = svc.saveTurn(ctx, alice, one, q, "late"); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("late reply resurrected deleted chat", err)
	}
	var n int
	if err = db.QueryRow(ctx, "SELECT count(*) FROM assistant_turns").Scan(&n); err != nil || n != 0 {
		t.Fatal("orphaned turns", n, err)
	}
}
