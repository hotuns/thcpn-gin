package export

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/testdb"
)

func TestV2ExportSeparatesMeasurementsFromStatus(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	gateway, source := uuid.New(), uuid.New()
	must := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	must(`INSERT INTO devices(id,name,serial_no,device_type,asset_no) VALUES($1,'Gateway','GATEWAY-SN','gateway','LR-70000001')`, gateway)
	must(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'v2','http_api','lorawan_v2','env:UNUSED',$2)`, source, admin)
	must(`INSERT INTO device_source_refs(device_id,data_source_id,adapter_code,external_key) VALUES($1,$2,'lorawan_v2','GATEWAY-SN')`, gateway, source)
	must(`INSERT INTO lorawan_physical_nodes(data_source_id,external_id,sn,gateway_device_id,node_index,asset_no) VALUES($1,1,'NODE-SN',$2,1,'LR-70000002'),($1,2,'UNSELECTED-NODE',$2,2,'LR-70000003')`, source, gateway)
	purposes := map[uuid.UUID]string{}
	for _, tc := range []struct{ key, purpose, node string }{{"temp", "measurement", "1"}, {"battery", "status", "1"}, {"rssi", "status", "1"}, {"battery", "status", "2"}, {"battery", "status", ""}, {"longitude", "location", ""}} {
		id := uuid.New()
		purposes[id] = tc.purpose + tc.node
		cfg := `{"gateway_sn":"GATEWAY-SN","metric":"` + tc.key + `"}`
		if tc.node != "" {
			cfg = `{"gateway_sn":"GATEWAY-SN","node_index":` + tc.node + `,"metric":"` + tc.key + `"}`
		}
		must(`INSERT INTO data_streams(id,device_id,code,name,type,purpose,created_by,created_by_type) VALUES($1,$2,$3,$4,'telemetry',$5,$6,'system_admin')`, id, gateway, tc.node+tc.key, tc.key, tc.purpose, admin)
		must(`INSERT INTO data_stream_bindings(data_stream_id,data_source_id,payload_type,adapter_code,adapter_config_json,created_by,created_by_type) VALUES($1,$2,'json','lorawan_v2',$3,$4,'system_admin')`, id, source, cfg, admin)
	}
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	index := 1
	for _, tc := range []struct {
		name         string
		data, status bool
		noNodes      bool
		calls        int
	}{{"data", true, false, false, 1}, {"status", false, true, false, 4}, {"both", true, true, false, 5}, {"gateway only", false, true, true, 2}} {
		t.Run(tc.name, func(t *testing.T) {
			called := map[uuid.UUID]bool{}
			runtime := segmentedRuntime{telemetry: func(q platform.TelemetryQuery) (platform.TelemetryResult, error) {
				called[q.Binding.DataStreamID] = true
				if purposes[q.Binding.DataStreamID] == "status2" {
					t.Fatal("queried an unselected node")
				}
				return platform.TelemetryResult{Complete: true, Points: []platform.TelemetryPoint{{Timestamp: start, Value: 12.5}}}, nil
			}}
			p := NewProcessor(db, nil, runtime, &exportTestStore{}, config.ExportConfig{}, nil)
			cfg := batchExportConfig{GatewayID: gateway.String(), GatewayName: "Gateway", DeviceIDs: []string{gateway.String()}, StartTime: start, EndTime: start.Add(time.Hour), IncludeData: tc.data, IncludeStatus: tc.status, NodeTargets: []device.NodeTarget{{Kind: "gateway_node", GatewayDeviceID: &gateway, NodeIndex: &index}}}
			if tc.noNodes {
				cfg.NodeTargets = nil
			}
			raw, _ := json.Marshal(cfg)
			validator := NewService(db, nil, config.ExportConfig{})
			if err := validator.validateDeviceBatch(ctx, uuid.Nil, uuid.Nil, gateway, "group_site_zip", raw, true); err != nil {
				t.Fatal(err)
			}
			var output bytes.Buffer
			if err := p.renderIndexedNodeZIP(ctx, cfg, &output); err != nil {
				t.Fatal(err)
			}
			if len(called) != tc.calls {
				t.Fatalf("queried %d streams, want %d", len(called), tc.calls)
			}
			archive, err := zip.NewReader(bytes.NewReader(output.Bytes()), int64(output.Len()))
			if err != nil {
				t.Fatal(err)
			}
			files := map[string]string{}
			for _, f := range archive.File {
				reader, _ := f.Open()
				body, _ := io.ReadAll(reader)
				reader.Close()
				files[f.Name] = string(body)
				if strings.Contains(f.Name, gateway.String()) || strings.Contains(string(body), gateway.String()) {
					t.Fatalf("export exposed a gateway UUID in %s", f.Name)
				}
			}
			data, ok := files["LR-70000002/data.csv"]
			if ok != tc.data {
				t.Fatal("wrong measurement file selection")
			}
			if tc.data && (strings.Contains(data, "battery") || !strings.Contains(data, "LR-70000001,LR-70000002,1")) {
				t.Fatalf("wrong measurement contents: %s", data)
			}
			status, ok := files["运行状态.csv"]
			if ok != tc.status {
				t.Fatal("wrong status file selection")
			}
			if tc.status {
				rows, err := csv.NewReader(strings.NewReader(status)).ReadAll()
				if err != nil {
					t.Fatal(err)
				}
				wantRows := 3
				if tc.noNodes {
					wantRows = 2
				}
				if len(rows) != wantRows || (!tc.noNodes && !strings.Contains(status, "NODE-SN")) || !strings.Contains(status, "longitude") || strings.Contains(status, "temp") {
					t.Fatalf("wrong status wide table %s", status)
				}
				if rows[0][0] != csvBOM+"网关资产编号" || rows[0][2] != "当前节点资产编号" || strings.Contains(status, "GATEWAY-SN") {
					t.Fatalf("wrong status identity columns: %s", status)
				}
				for _, row := range rows[1:] {
					if row[0] != "LR-70000001" || row[4] != "2026-11-01 08:00:00" {
						t.Fatalf("identity/time lost: %v", row)
					}
					if row[3] == "1" && row[2] != "LR-70000002" || row[3] == "" && (row[1] != "" || row[2] != "") {
						t.Fatalf("wrong node asset number for status row: %v", row)
					}
				}
			}
		})
	}

	t.Run("shared pages and isolated failures", func(t *testing.T) {
		var calls atomic.Int32
		var rejectAll atomic.Bool
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if rejectAll.Load() || strings.Contains(r.URL.Path, "/node/2/") {
				http.Error(w, "PRIVATE", 401)
				return
			}
			q := r.URL.Query()
			page := q.Get("page")
			ts := q.Get("start_at")
			if page == "2" {
				ts = q.Get("end_at")
			}
			fmt.Fprintf(w, `{"success":true,"payload":{"pagination":{"current_page":%s,"total_page":2},"data":[{"ts":%s,"temp":12.125,"battery":3.21,"rssi":-50,"longitude":90}]}}`, page, ts)
		}))
		defer server.Close()
		t.Setenv("UNUSED", fmt.Sprintf(`{"base_url":%q,"username":"test","password":"secret"}`, server.URL))
		p := NewProcessor(db, nil, nil, nil, config.ExportConfig{}, nil)
		second := 2
		cfg := batchExportConfig{GatewayID: gateway.String(), StartTime: start, EndTime: start.Add(33 * 24 * time.Hour), IncludeData: true, IncludeStatus: true, NodeTargets: []device.NodeTarget{{Kind: "gateway_node", GatewayDeviceID: &gateway, NodeIndex: &second}, {Kind: "gateway_node", GatewayDeviceID: &gateway, NodeIndex: &index}}}
		for n := 3; n <= 14; n++ {
			must(`INSERT INTO lorawan_physical_nodes(data_source_id,external_id,sn,gateway_device_id,node_index,asset_no) VALUES($1,$2,$3,$4,$6,$5)`, source, n, fmt.Sprintf("NODE-%d", n), gateway, fmt.Sprintf("LR-%08d", 70000001+n), n)
			cfg.NodeTargets = append(cfg.NodeTargets, device.NodeTarget{Kind: "gateway_node", GatewayDeviceID: &gateway, NodeIndex: &n})
			for _, metric := range []string{"temp", "battery"} {
				id := uuid.New()
				purpose := "measurement"
				if metric == "battery" {
					purpose = "status"
				}
				must(`INSERT INTO data_streams(id,device_id,code,name,type,purpose,created_by,created_by_type) VALUES($1,$2,$3,$4,'telemetry',$5,$6,'system_admin')`, id, gateway, fmt.Sprintf("%d%s", n, metric), metric, purpose, admin)
				binding := fmt.Sprintf(`{"gateway_sn":"GATEWAY-SN","node_index":%d,"metric":%q}`, n, metric)
				must(`INSERT INTO data_stream_bindings(data_stream_id,data_source_id,payload_type,adapter_code,adapter_config_json,created_by,created_by_type) VALUES($1,$2,'json','lorawan_v2',$3,$4,'system_admin')`, id, source, binding, admin)
			}
		}
		var buf bytes.Buffer
		if err := p.renderIndexedNodeZIP(ctx, cfg, &buf); err != nil {
			t.Fatal(err)
		}
		// Two windows x two pages for the gateway and 13 healthy nodes. Node 2 fails once.
		if calls.Load() != 57 {
			t.Fatalf("unexpected page count %d", calls.Load())
		}
		zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
		if err != nil {
			t.Fatal(err)
		}
		data := readZipFile(t, zr, "LR-70000002/data.csv")
		status := readZipFile(t, zr, "运行状态.csv")
		report := readZipFile(t, zr, "generation-report.csv")
		if strings.Count(data, "12.125") != 3 || strings.Count(status, "3.21") != 42 || !strings.Contains(report, "节点 2") || !strings.Contains(report, "[battery]") || !strings.Contains(report, "HTTP 401") || strings.Contains(report, "PRIVATE") {
			t.Fatalf("%s %s %s", data, status, report)
		}
		rejectAll.Store(true)
		err = p.renderIndexedNodeZIP(ctx, cfg, &bytes.Buffer{})
		if err == nil || !strings.Contains(err.Error(), "HTTP 401") || !strings.Contains(err.Error(), "LR-70000001") {
			t.Fatalf("all failed: %v", err)
		}
	})
}
