package openapiaccess

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/datasource"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/telemetry"
	"thcpn-gin/internal/testdb"
)

type pullFixture struct {
	t                                   *testing.T
	db                                  *pgxpool.Pool
	gateway, stream, org, source, admin uuid.UUID
	secret                              string
	h                                   *Handler
}
type records []telemetry.Point

func (p *records) QueryTelemetry(_ context.Context, _ platform.DataSource, q platform.TelemetryQuery) (platform.TelemetryResult, error) {
	r := platform.TelemetryResult{Complete: true}
	for _, pt := range *p {
		if pt.Timestamp.Before(q.Start) || pt.Timestamp.After(q.End) {
			continue
		}
		if len(r.Points) == q.Limit {
			r.Complete = false
			break
		}
		r.Points = append(r.Points, pt)
	}
	r.Sampled = q.Adaptive
	return r, nil
}
func (f *pullFixture) exec(query string, args ...any) {
	f.t.Helper()
	if _, err := f.db.Exec(f.t.Context(), query, args...); err != nil {
		f.t.Fatal(err)
	}
}
func newPullFixture(t *testing.T, r *records) *pullFixture {
	db := testdb.Open(t, 0)
	f := &pullFixture{t: t, db: db, org: uuid.New(), admin: testdb.Admin(t, db), gateway: uuid.New(), source: uuid.New(), stream: uuid.New()}
	owner := uuid.New()
	f.exec(`INSERT INTO users(id,name,email) VALUES($1,'Owner','pull@test.example')`, owner)
	f.exec(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)`, f.org, owner)
	f.exec(`INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,reason,actor_admin_id) VALUES($1,'addon','api_read',1,'test API access',$2)`, f.org, f.admin)
	f.exec(`INSERT INTO devices(id,name,device_type) VALUES($1,'Gateway','gateway')`, f.gateway)
	f.exec(`INSERT INTO device_assignments(device_id,workspace_id) VALUES($1,$2)`, f.gateway, f.org)
	f.exec(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'v2','http_api','lorawan_v2','env:TEST_OPEN_PULL',$2)`, f.source, f.admin)
	f.exec(`INSERT INTO device_source_refs(device_id,data_source_id,adapter_code,external_key) VALUES($1,$2,'lorawan_v2','GW')`, f.gateway, f.source)
	f.exec(`INSERT INTO lorawan_physical_nodes(data_source_id,external_id,sn,gateway_device_id,node_index) VALUES($1,1,'NODE-100',$2,100)`, f.source, f.gateway)
	f.exec(`INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,'temp','温度','telemetry',$3,'system_admin')`, f.stream, f.gateway, f.admin)
	f.exec(`INSERT INTO data_stream_bindings(data_stream_id,data_source_id,payload_type,adapter_code,adapter_config_json,created_by,created_by_type) VALUES($1,$2,'json','lorawan_v2','{"gateway_sn":"GW","node_index":100,"metric":"temp"}',$3,'system_admin')`, f.stream, f.source, f.admin)
	ds := datasource.NewService(db)
	s := NewService(db, nil)
	key, err := s.Create(t.Context(), f.org, owner, "data", nil)
	if err != nil {
		t.Fatal(err)
	}
	f.secret = key.Secret
	f.h = NewHandler(s, telemetry.NewService(db, ds, r, config.QueryLimitsConfig{MaxPoints: 3}), nil, ds, nil, nil, nil, "test-only-signing-key")
	return f
}
func (f *pullFixture) get(handler gin.HandlerFunc, id uuid.UUID, q string, want int) []byte {
	f.t.Helper()
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Params = gin.Params{{Key: "device_id", Value: id.String()}}
	c.Request = httptest.NewRequest("GET", "/?"+q, nil)
	c.Request.Header.Set("Authorization", "Bearer "+f.secret)
	handler(c)
	if w.Code != want {
		f.t.Fatalf("got %d, want %d: %s", w.Code, want, w.Body.String())
	}
	return w.Body.Bytes()
}
func TestOpenCatalogIncludesOptionalObservation(t *testing.T) {
	f := newPullFixture(t, &records{})
	f.exec(`INSERT INTO stream_observations(stream_id,standard_code,position_text,depth_cm,origin) VALUES($1,'soil_temp','板后',20,'manual')`, f.stream)
	var resp struct {
		Items []OpenDataStream `json:"items"`
	}
	raw := f.get(f.h.ListDataStreams, f.gateway, "", 200)
	if err := json.Unmarshal(raw, &resp); err != nil || len(resp.Items) != 1 || resp.Items[0].Observation == nil {
		t.Fatal(string(raw), err)
	}
	o := resp.Items[0].Observation
	if o.Code != "soil_temp" || o.Position != "板后" || o.Depth == nil || *o.Depth != 20 || resp.Items[0].Code != "temp" {
		t.Fatal(o)
	}
	f.exec(`UPDATE device_assignments SET status='removed',unassigned_at=now() WHERE device_id=$1`, f.gateway)
	f.get(f.h.ListDataStreams, f.gateway, "", 404)
}

func TestRawPagesIncludeTiesZeroAndExactBoundary(t *testing.T) {
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	rows := records{{Timestamp: start, Value: 0}, {Timestamp: start, Value: 1}, {Timestamp: start.Add(time.Hour), Value: 2.123456789}, {Timestamp: start.Add(2 * time.Hour), Value: 3}, {Timestamp: start.Add(3 * time.Hour), Value: 99}}
	f := newPullFixture(t, &rows)
	q := "start_time=2026-01-01T00:00:00Z&end_time=2026-01-01T03:00:00Z&page_size=1"
	var got []float64
	for i := 0; i < 12; i++ {
		var page struct {
			Items  []telemetry.Point
			Cursor string `json:"next_cursor"`
			More   bool   `json:"has_more"`
		}
		if err := json.Unmarshal(f.get(f.h.RawTelemetry, f.gateway, q, 200), &page); err != nil {
			t.Fatal(err)
		}
		if len(page.Items) > 1 {
			t.Fatal("exceeded page size")
		}
		for _, pt := range page.Items {
			got = append(got, pt.Value)
		}
		if !page.More {
			break
		}
		if page.Cursor == "" {
			t.Fatal("lost continuation")
		}
		q = "cursor=" + url.QueryEscape(page.Cursor)
	}
	if len(got) != 4 || got[0] != 0 || got[1] != 1 || got[2] != 2.123456789 || got[3] != 3 {
		t.Fatal(got)
	}
	f.get(f.h.RawTelemetry, f.gateway, q+"bad", 400)
	f.get(f.h.RawTelemetry, uuid.New(), q, 404)
}

func TestIncrementalLateDataAndLostAssignment(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	rows := records{{Timestamp: now.Add(-time.Hour), Value: 8}}
	f := newPullFixture(t, &rows)
	type response struct {
		Checkpoint string `json:"next_cursor"`
		More       bool   `json:"has_more"`
		Items      []telemetry.Point
	}
	read := func(q string) response {
		t.Helper()
		var p response
		if err := json.Unmarshal(f.get(f.h.Incremental, f.gateway, q, 200), &p); err != nil || p.Checkpoint == "" {
			t.Fatal(err, p)
		}
		return p
	}
	first := read("start_time=" + now.Add(-6*time.Hour).Format(time.RFC3339) + "&overlap_seconds=7200")
	if first.More || len(first.Items) != 1 {
		t.Fatal(first)
	}
	rows = append(rows, telemetry.Point{Timestamp: now.Add(-90 * time.Minute), Value: 9}, telemetry.Point{Timestamp: now.Add(-4 * time.Hour), Value: 5})
	q := "cursor=" + url.QueryEscape(first.Checkpoint)
	next := read(q)
	if len(next.Items) != 2 || next.Items[0].Value != 9 || next.Items[1].Value != 8 {
		t.Fatal(next)
	}
	f.get(f.h.RawTelemetry, f.gateway, q, 400)
	f.exec(`UPDATE device_assignments SET status='removed',unassigned_at=now() WHERE device_id=$1`, f.gateway)
	f.get(f.h.Incremental, f.gateway, q, 404)
}

func TestLatestDoesNotTrustTruncatedPrefix(t *testing.T) {
	now := time.Now().UTC()
	rows := records{}
	for i := 5; i >= 1; i-- {
		rows = append(rows, telemetry.Point{Timestamp: now.Add(-time.Duration(i) * time.Hour), Value: float64(i - 1)})
	}
	f := newPullFixture(t, &rows)
	var result struct{ Items []telemetry.Point }
	if err := json.Unmarshal(f.get(f.h.Latest, f.gateway, "", 200), &result); err != nil || len(result.Items) != 1 || result.Items[0].Value != 0 || !result.Items[0].Timestamp.Equal(now.Add(-time.Hour)) {
		t.Fatal(result, err)
	}
	f.get(f.h.Latest, f.gateway, "data_stream_ids="+uuid.NewString(), 400)
}

func TestNodeCatalogIncludesOnlyCurrentNodesAndAuthorizesChildByGateway(t *testing.T) {
	f := newPullFixture(t, &records{})
	f.exec(`INSERT INTO node_profiles(device_id,node_index,name,updated_by,updated_by_type) VALUES($1,2,'old',$2,'system_admin')`, f.gateway, f.admin)
	var catalog struct {
		Items []struct {
			Index   int         `json:"node_index"`
			SN      string      `json:"node_sn"`
			Device  uuid.UUID   `json:"device_id"`
			Streams []uuid.UUID `json:"data_stream_ids"`
		}
	}
	if err := json.Unmarshal(f.get(f.h.Nodes, f.gateway, "", 200), &catalog); err != nil || len(catalog.Items) != 1 || catalog.Items[0].SN != "NODE-100" || catalog.Items[0].Index != 100 || catalog.Items[0].Device != f.gateway || len(catalog.Items[0].Streams) != 1 || catalog.Items[0].Streams[0] != f.stream {
		t.Fatal(err, catalog)
	}
	parent, child, src := uuid.New(), uuid.New(), uuid.New()
	f.exec(`INSERT INTO devices(id,name,device_type) VALUES($1,'Parent','gateway'),($2,'Child','gateway_node')`, parent, child)
	f.exec(`INSERT INTO device_assignments(device_id,workspace_id) VALUES($1,$2)`, parent, f.org)
	f.exec(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'Legacy','mysql','thcpn','env:UNUSED',$2)`, src, f.admin)
	f.exec(`INSERT INTO device_relations(parent_device_id,child_device_id,relation_type,data_source_id,external_parent_device_id,external_child_device_id) VALUES($1,$2,'gateway_node',$3,1,2)`, parent, child, src)
	if err := json.Unmarshal(f.get(f.h.Nodes, parent, "", 200), &catalog); err != nil || len(catalog.Items) != 1 || catalog.Items[0].Device != child {
		t.Fatal(err, catalog)
	}
	f.get(f.h.ListDataStreams, child, "", 200)
	f.exec(`UPDATE device_assignments SET status='removed',unassigned_at=now() WHERE device_id=$1`, parent)
	f.get(f.h.ListDataStreams, child, "", 404)
}

func TestRuntimeReadsConnectionAndOnlyBoundNode(t *testing.T) {
	f := newPullFixture(t, &records{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var data string
		switch r.URL.Path {
		case "/device/GW/connection":
			data = `{"gateway_sn":"GW","state":"offline","client_id":"private","checked_at":"2026-04-01T00:00:00Z"}`
		case "/device/GW/info":
			data = `{"battery":0,"cell":99,"ts":1700000000,"iccid":"private"}`
		case "/device/GW/node/100/latest":
			data = `{"battery":3.8,"rssi":-81,"snr":0,"sd_card_rate":0.1,"ts":1700000000}`
		default:
			t.Errorf("unexpected upstream %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		fmt.Fprintf(w, `{"success":true,"payload":%s}`, data)
	}))
	defer server.Close()
	t.Setenv("TEST_OPEN_PULL", fmt.Sprintf(`{"base_url":%q,"username":"test","password":"test"}`, server.URL))
	body := string(f.get(f.h.Runtime, f.gateway, "", 200))
	if !strings.Contains(body, `"connection":"offline"`) || !strings.Contains(body, `"battery":0`) || strings.Contains(body, "private") || strings.Contains(body, "99") {
		t.Fatal(body)
	}
	body = string(f.get(f.h.Runtime, f.gateway, "node_index=100", 200))
	if !strings.Contains(body, `"sd_card_rate":10`) || !strings.Contains(body, `"snr":0`) || !strings.Contains(body, `"rssi":-81`) {
		t.Fatal(body)
	}
	f.get(f.h.Runtime, f.gateway, "node_index=2", 400)
}

func TestReadThroughEmptyPagePreservesCursorScopeAndRangeLimit(t *testing.T) {
	rows := records{{Timestamp: time.Date(2026, 1, 6, 0, 0, 0, 0, time.UTC), Value: 42}}
	f := newPullFixture(t, &rows)
	q := "start_time=2026-01-01T00:00:00Z&end_time=2026-01-07T00:00:00Z"
	var page struct {
		Items  []telemetry.Point
		Cursor string `json:"next_cursor"`
		More   bool   `json:"has_more"`
	}
	if err := json.Unmarshal(f.get(f.h.RawTelemetry, f.gateway, q, 200), &page); err != nil || len(page.Items) != 0 || !page.More || page.Cursor == "" {
		t.Fatal(page, err)
	}
	q = "cursor=" + url.QueryEscape(page.Cursor)
	if err := json.Unmarshal(f.get(f.h.RawTelemetry, f.gateway, q, 200), &page); err != nil || len(page.Items) != 1 || page.More || page.Items[0].Value != 42 {
		t.Fatal(page, err)
	}
	var owner uuid.UUID
	if err := f.db.QueryRow(t.Context(), "SELECT owner_user_id FROM workspaces WHERE id=$1", f.org).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	second, err := NewService(f.db, nil).Create(t.Context(), f.org, owner, "other", nil)
	if err != nil {
		t.Fatal(err)
	}
	f.secret = second.Secret
	f.get(f.h.RawTelemetry, f.gateway, q, 400)
	f.get(f.h.RawTelemetry, f.gateway, "start_time=2024-01-01T00:00:00Z&end_time=2026-01-07T00:00:00Z", 400)
}

func TestV2FormalRawSkipsEmptyUpstreamPageAndNull(t *testing.T) {
	f := newPullFixture(t, &records{})
	f.exec(`INSERT INTO device_observation_starts(device_id,node_index,starts_at,updated_by) VALUES($1,100,to_timestamp(1700000000),$2)`, f.gateway, f.admin)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/device/GW/node/100/data" || r.URL.Query().Get("start_at") != "1700000000" {
			t.Errorf("wrong source or cutoff: %s", r.URL.String())
		}
		data := "[]"
		page := r.URL.Query().Get("page")
		if page == "2" {
			data = `[{"ts":1699999999,"temp":7},{"ts":1700000001,"temp":null},{"ts":1700000002,"temp":0}]`
		}
		fmt.Fprintf(w, `{"success":true,"payload":{"data":%s,"pagination":{"current_page":%s,"total_page":2}}}`, data, page)
	}))
	defer server.Close()
	t.Setenv("TEST_OPEN_PULL", fmt.Sprintf(`{"base_url":%q,"username":"test","password":"test"}`, server.URL))
	ds := datasource.NewService(f.db)
	f.h = NewHandler(NewService(f.db, nil), telemetry.NewService(f.db, ds, datasource.NewRuntime(nil, f.db), config.QueryLimitsConfig{}), nil, ds, nil, nil, nil, "test-only-signing-key")
	var result struct{ Items []telemetry.Point }
	if err := json.Unmarshal(f.get(f.h.RawTelemetry, f.gateway, "start_time=2023-11-14T21:00:00Z&end_time=2023-11-14T23:00:00Z", 200), &result); err != nil || len(result.Items) != 1 || result.Items[0].Timestamp.Unix() != 1700000002 || result.Items[0].Value != 0 {
		t.Fatal(result, err)
	}
}

func TestIncrementalCatchesUpInBoundedWindows(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	rows := records{{Timestamp: now.Add(-25 * time.Hour), Value: 7}, {Timestamp: now.Add(-time.Minute), Value: 8}}
	f := newPullFixture(t, &rows)
	ds := datasource.NewService(f.db)
	f.h = NewHandler(NewService(f.db, nil), telemetry.NewService(f.db, ds, &rows, config.QueryLimitsConfig{MaxHistoryDays: 1}), nil, ds, nil, nil, nil, "test-only-signing-key")
	q := "start_time=" + now.Add(-26*time.Hour).Format(time.RFC3339)
	var values []float64
	for i := 0; i < 5; i++ {
		var p struct {
			Cursor string `json:"next_cursor"`
			More   bool   `json:"has_more"`
			Items  []telemetry.Point
		}
		if err := json.Unmarshal(f.get(f.h.Incremental, f.gateway, q, 200), &p); err != nil || p.Cursor == "" {
			t.Fatal(err)
		}
		for _, pt := range p.Items {
			values = append(values, pt.Value)
		}
		q = "cursor=" + url.QueryEscape(p.Cursor)
		if !p.More {
			break
		}
	}
	if len(values) != 2 || values[0] != 7 || values[1] != 8 {
		t.Fatal(values)
	}
	f.get(f.h.Incremental, f.gateway, q, 200)
}
