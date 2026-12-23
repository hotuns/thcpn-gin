package assistant

import (
	"context"
	"encoding/json"
	"github.com/google/uuid"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/datastream"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/permission"
	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/telemetry"
	"thcpn-gin/internal/testdb"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type testReader struct{}

func (testReader) Query(_ context.Context, q telemetry.QueryInput) (telemetry.QueryResult, error) {
	return telemetry.QueryResult{Series: []telemetry.Series{{DataStreamID: *q.DataStreamID, Complete: true, SourceCount: 3, Points: []telemetry.Point{{Timestamp: q.StartTime, Value: 0}, {Timestamp: q.StartTime.Add(time.Minute), Value: 0}, {Timestamp: q.EndTime, Value: 6}}}}}, nil
}
func TestAssistantWorkflow(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	testdb.Apply(t, db, "../../migrations/000079_assistant_conversations.down.sql")
	testdb.Apply(t, db, "../../migrations/000078_observation_assistant.down.sql")
	testdb.ApplyRange(t, db, 77, 79)
	admin := testdb.Admin(t, db)
	actor := systemsettings.Actor{ID: admin}
	cfg := config.Default()
	cfg.Auth.AdminJWTSecret = "assistant-only-test-secret"
	settings := systemsettings.New(db, cfg)
	user, org, dev, stream := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, e := db.Exec(ctx, sql, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec(`INSERT INTO users(id,name,email) VALUES($1,'Owner','ai@test.example')`, user)
	exec(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Research',$2)`, org, user)
	exec(`INSERT INTO workspace_members(workspace_id,user_id,role_id,scope_id,template_code) SELECT $1,$2,id,$1,'owner' FROM roles WHERE code='owner' AND workspace_id IS NULL LIMIT 1`, org, user)
	exec(`INSERT INTO workspace_member_permissions(member_id,permission_id) SELECT wm.id,rp.permission_id FROM workspace_members wm JOIN role_permissions rp ON rp.role_id=wm.role_id WHERE wm.workspace_id=$1`, org)
	exec(`INSERT INTO devices(id,name,device_type) VALUES($1,'Station','standalone')`, dev)
	exec(`INSERT INTO device_assignments(device_id,workspace_id) VALUES($1,$2)`, dev, org)
	exec(`INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,'temperature','气温','telemetry',$3,'system_admin')`, stream, dev, admin)
	exec(`INSERT INTO data_streams(device_id,code,name,type,created_by,created_by_type,purpose) VALUES($1,'battery','电压','telemetry',$2,'system_admin','status')`, dev, admin)
	before, e := settings.AssistantSettings(ctx)
	if e != nil || before.Enabled || before.Configured {
		t.Fatalf("default %+v %v", before, e)
	}
	v := systemsettings.AssistantSettings{Endpoint: "https://model.example/v1", Model: "test-model", Enabled: true, MonthlyLimit: 1}
	saved, e := settings.SaveAssistant(ctx, systemsettings.AssistantInput{AssistantSettings: v, APIKey: "key-for-unit-test"}, false, actor)
	if e != nil || !saved.Configured || strings.Contains(encode(saved), "key-for-unit-test") {
		t.Fatal(e)
	}
	var encrypted bool
	if e = db.QueryRow(ctx, "SELECT position('key-for-unit-test'::bytea IN sealed_key)=0 FROM assistant_settings").Scan(&encrypted); e != nil || !encrypted {
		t.Fatal("plaintext credential")
	}
	bad := v
	bad.Endpoint = "https://changed.example/v1"
	if _, e = settings.SaveAssistant(ctx, systemsettings.AssistantInput{AssistantSettings: bad}, false, actor); e == nil {
		t.Fatal("reused key at different endpoint")
	}
	if _, e = settings.SaveAssistant(ctx, systemsettings.AssistantInput{AssistantSettings: v}, false, actor); e != nil {
		t.Fatal(e)
	}
	svc := Service{DB: db, Settings: settings, Permissions: permission.NewChecker(sqlc.New(db)), Devices: device.NewService(db), Streams: datastream.NewService(db), Data: testReader{}}
	calls := 0
	svc.client = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		body, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer key-for-unit-test" || strings.Contains(string(body), "电压") || strings.Contains(string(body), stream.String()) || strings.Contains(string(body), dev.String()) {
			t.Fatal("unexpected model input")
		}
		var out = message{Role: "assistant"}
		add := func(name, args string) {
			var c call
			c.ID = uuid.NewString()
			c.Type = "function"
			c.Function.Name = name
			c.Function.Arguments = args
			out.ToolCalls = append(out.ToolCalls, c)
		}
		switch calls {
		case 1:
			add("search", "{}")
		case 2:
			add("catalog", `{"device":1}`)
		case 3:
			add("observe", `{"metrics":[1]}`)
			add("prepare_export", `{"devices":[1]}`)
		case 4:
			if !strings.Contains(string(body), "longest_zero_run") || strings.Contains(string(body), "points") {
				t.Error("model should receive statistics only")
			}
			out.Content = "观测结果"
		default:
			t.Fatal("extra model call")
		}
		j, _ := json.Marshal(obj{"choices": []obj{{"message": out}}, "usage": obj{"prompt_tokens": 30, "completion_tokens": 5}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(j)))}, nil
	})}
	q := Question{Text: "查询气温并准备导出"}
	who := auth.Actor{UserID: user}
	if _, e = svc.Ask(ctx, who, uuid.New(), q); apperr.KindOf(e) != apperr.KindPermissionDenied {
		t.Fatalf("other workspace: %v", e)
	}
	if _, e = svc.Ask(ctx, auth.Actor{UserID: uuid.New()}, org, q); apperr.KindOf(e) != apperr.KindPermissionDenied {
		t.Fatalf("outsider: %v", e)
	}
	result, e := svc.Ask(ctx, who, org, q)
	if e != nil || len(result.Series) != 1 || result.Series[0].Stats.Mean != 2 || result.Series[0].Stats.LongestZeroRun != 2 || result.Export == nil || result.Export.Images {
		t.Fatalf("unexpected answer: %+v %v", result, e)
	}
	var jobs int
	if result.Conversation == nil || result.Conversation.Revision != 1 {
		t.Fatal("missing conversation")
	}
	thread, err := svc.readThread(ctx, user, org, result.Conversation.ID, 0, 20)
	if err != nil || len(thread.Turns) != 1 || thread.Turns[0].Answer != result.Text || strings.Contains(encode(thread), "points") {
		t.Fatal("incorrect private history", err)
	}
	exec("DELETE FROM assistant_conversations WHERE id=$1", result.Conversation.ID)
	if e = db.QueryRow(ctx, "SELECT count(*) FROM export_jobs").Scan(&jobs); e != nil || jobs != 0 {
		t.Fatal("draft wrote a job")
	}
	if _, e = svc.Ask(ctx, who, org, q); apperr.KindOf(e) != apperr.KindRateLimited {
		t.Fatalf("cap: %v", e)
	}
	if _, e = settings.SaveAssistant(ctx, systemsettings.AssistantInput{}, true, actor); e != nil {
		t.Fatal(e)
	}
	if _, e = svc.Ask(ctx, who, org, q); apperr.KindOf(e) != apperr.KindConflict {
		t.Fatal("disabled model accessible")
	}
	now := time.Now().In(beijing)
	rows, total, e := report(ctx, db, time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, beijing), "research", 1)
	if e != nil || total != 1 || len(rows) != 1 || rows[0].InputTokens != 120 || rows[0].OutputTokens != 20 || rows[0].Questions != 1 || rows[0].Succeeded != 1 || rows[0].Calls != 4 {
		t.Fatalf("usage: %+v %v", rows, e)
	}
	// Two simultaneous requests for the last remaining question must not both pass.
	v.MonthlyLimit = 2
	type admission struct {
		id  uuid.UUID
		err error
	}
	ch := make(chan admission, 2)
	for range 2 {
		go func() { id, err := reserve(ctx, db, org, user, v); ch <- admission{id, err} }()
	}
	winner, loser := <-ch, <-ch
	if winner.err != nil {
		winner, loser = loser, winner
	}
	if winner.err != nil || apperr.KindOf(loser.err) != apperr.KindRateLimited {
		t.Fatal("quota race", winner.err, loser.err)
	}
	if e = finish(ctx, db, winner.id, meter{Calls: 1, Unmetered: 1}, false); e != nil {
		t.Fatal(e)
	}
	if _, e = reserve(ctx, db, org, user, v); e != nil {
		t.Fatal("failure did not release the quota", e)
	}
}
func TestProviderOnlyPublicAndSanitized(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "::ffff:127.0.0.1", "192.168.1.1", "169.254.169.254", "fc00::1", "::1", "100.100.100.200"} {
		if publicAddress(netip.MustParseAddr(ip)) {
			t.Fatalf("private address %s", ip)
		}
	}
	client := modelClient()
	client.Transport = transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 401, Body: io.NopCloser(strings.NewReader("never echo me"))}, nil
	})
	m := meter{}
	_, e := complete(t.Context(), client, systemsettings.AssistantSettings{Endpoint: "https://example.org/v1"}, "test", nil, false, &m)
	if e == nil || strings.Contains(e.Error(), "never echo me") || m.Calls != 1 || m.Unmetered != 1 {
		t.Fatal("unsafe model error")
	}
}
