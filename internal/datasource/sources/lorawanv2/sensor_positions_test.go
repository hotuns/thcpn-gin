package lorawanv2

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/datastream"
	"thcpn-gin/internal/standardmetric"
	"thcpn-gin/internal/testdb"
)

func TestReconcilePreservesSensorPositionsAndSavedMetrics(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	content := []any{[]any{"485", []any{"0103", []any{[]any{"t", "rule", "°C"}, []any{"w", "rule", "%"}}}}}
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodGet {
			t.Errorf("unexpected device write %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch r.URL.Path {
		case "/device/GW-1":
			fmt.Fprint(w, `{"success":true,"payload":{"sn":"GW-1","node_count":1}}`)
		case "/device/GW-1/nodes":
			fmt.Fprint(w, `{"success":true,"payload":{"gateway_sn":"GW-1","bound_node_count":1,"data":[{"id":1,"sn":"SN1","gateway_sn":"GW-1","node_index":1}]}}`)
		case "/device/GW-1/infos":
			fmt.Fprint(w, `{"success":true,"payload":{"data":[],"pagination":{"total_page":1}}}`)
		case "/device/GW-1/node/1/sensor_config/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "payload": nativeSensorConfig{ID: 11, Content: content, WaitTime: 5}})
		default:
			t.Errorf("unexpected source path %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	s, _, device, admin := nodeConfigTestService(t, db, server.URL)
	template := func(tempName string) platform.SensorTemplateWriteInput {
		metrics := []map[string]any{
			{"key": "t", "standard_code": "soil_temp", "info": map[string]any{"name": tempName, "unit": "°C"}},
			{"key": "w", "standard_code": "soil_water", "info": map[string]any{"name": "水分", "unit": "%"}},
		}
		return platform.SensorTemplateWriteInput{SensorType: "土壤探头", Metrics: metrics, Params: map[string]any{"contents": []any{metrics[0], metrics[1]}}, Variants: map[string]map[string]any{"lorawan_v2": {"wait_time": float64(5), "content": content}}, Status: "active", ActorID: admin}
	}
	created, err := s.CreateSensorTemplate(ctx, template("土温"))
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := s.compileLoRaWANV2NodeConfig(ctx, map[string]any{"mode": "templates", "template_instances": []any{map[string]any{"template_id": float64(created.ID)}}})
	if err != nil {
		t.Fatal(err)
	}
	upstream := int64(11)
	if err = s.saveLoRaWANV2NodeConfigSnapshot(ctx, device, 1, &upstream, cfg, admin); err != nil {
		t.Fatal(err)
	}
	reconcile := func() {
		t.Helper()
		if _, err := s.ReconcileConfig(ctx, device, admin); err != nil {
			t.Fatal(err)
		}
	}
	reconcile()
	service := datastream.NewService(db)
	changes := []datastream.FieldChange{}
	bindings := map[uuid.UUID]string{}
	signature := func(id uuid.UUID) string {
		t.Helper()
		var result string
		if err := db.QueryRow(ctx, `SELECT concat(id,adapter_config_json::text) FROM data_stream_bindings WHERE data_stream_id=$1 AND status='active'`, id).Scan(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	items, err := service.ListByDevice(ctx, device)
	if err != nil {
		t.Fatal(err)
	}
	zero, depth := 0.0, 20.0
	for _, v := range items {
		if v.Purpose != "measurement" {
			continue
		}
		if v.Observation == nil || v.Observation.Code == "" || v.Unit == nil {
			t.Fatalf("missing standard %+v", v)
		}
		bindings[v.ID] = signature(v.ID)
		changes = append(changes, datastream.FieldChange{ID: v.ID, Name: v.Name, Code: v.Code, Unit: *v.Unit, Revision: v.Observation.Revision,
			Details: standardmetric.Details{Code: v.Observation.Code, Position: "板后", Depth: &depth, Height: &zero}})
	}
	if len(changes) != 2 {
		t.Fatalf("want two measurements, got %d", len(changes))
	}
	entry := audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &admin, Action: "data_stream.observation", ResourceType: "data_stream", Result: audit.ResultSuccess}
	before := calls.Load()
	if err := service.SaveFields(ctx, changes, entry); err != nil {
		t.Fatal(err)
	}
	for i := range changes {
		changes[i].Revision++
	}
	// Override one depth, then try a stale batch. Neither row may be partially overwritten.
	temp := changes[0]
	if temp.Details.Code != "soil_temp" {
		temp = changes[1]
	}
	separate := 10.0
	temp.Depth = &separate
	if err := service.SaveFields(ctx, []datastream.FieldChange{temp}, entry); err != nil {
		t.Fatal(err)
	}
	for i := range changes {
		changes[i].Position = "板前"
	}
	if err := service.SaveFields(ctx, changes, entry); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("stale positions accepted", err)
	}
	if _, err := s.UpdateSensorTemplate(ctx, created.ID, template("后续模板的温度")); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != before {
		t.Fatal("metadata edit contacted the device")
	}
	reconcile()
	for _, v := range changes {
		current, err := service.Get(ctx, v.ID)
		if err != nil {
			t.Fatal(err)
		}
		want := depth
		if v.Details.Code == "soil_temp" {
			want = separate
		}
		o := current.Observation
		if current.Name != v.Name || current.Code != v.Code || signature(v.ID) != bindings[v.ID] || o == nil || o.Code != v.Details.Code || o.Position != "板后" || o.Depth == nil || *o.Depth != want || o.Height == nil || *o.Height != 0 {
			t.Fatalf("reconcile changed stream or observation: %+v %+v", current, o)
		}
	}
}
