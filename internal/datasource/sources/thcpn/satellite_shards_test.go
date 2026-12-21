package thcpn

import (
	"strings"
	"testing"
	"time"

	"thcpn-gin/internal/datasource/platform"
)

func TestObservationShardStrategy(t *testing.T) {
	for _, tc := range []struct{ role, model, configured, want string }{
		{"standalone", "eco_beidou", "cutover", "index"},
		{"standalone", "eco_tiantong", "", "index"},
		{"standalone", "zc300", "index", "index"},
		{"standalone", "zc300", "cutover", "cutover"},
		{"standalone", "", "", "cutover"},
		{"standalone", "北斗版", "", "cutover"},
		{"gateway", "gt100", "", "index"},
		{"gateway_node", "", "", "index"},
	} {
		if got := observationShardStrategy(tc.role, tc.model, tc.configured); got != tc.want {
			t.Errorf("%+v: got %q", tc, got)
		}
	}
}

// The exact same existing bindings must follow product changes in either
// direction, even when the monthly table also contains data for this device.
func TestSatelliteReadsFollowCurrentModel(t *testing.T) {
	ctx := t.Context()
	f := newTHCPNConfigTestDevice(t)
	runtime := newTestRuntime(nil)
	t.Cleanup(runtime.Close)
	f.svc.Runtime = runtime
	configID := f.saveSourceConfig(t, `{"temp":{"desc":"温度","type":"temperature"},"cam":{"desc":"相机","type":"image"}}`)
	result := f.reconcile(t, configID)
	if len(result.Bindings) != 2 {
		t.Fatalf("bindings: %d", len(result.Bindings))
	}
	source, err := f.svc.loadTHCPNSyncDataSource(ctx, result.Bindings[0].DataSourceID)
	if err != nil {
		t.Fatal(err)
	}
	src := platform.DataSourceFromSQL(source)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.mysql.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE TABLE device_data_index(tb_name VARCHAR(64),start_at DATETIME,end_at DATETIME)")
	exec("INSERT INTO device_data_index VALUES ('device_data_154','2026-07-01','2026-07-31 23:59:59')")
	exec("CREATE TABLE device_data_154(id BIGINT AUTO_INCREMENT PRIMARY KEY,device_id BIGINT,device_config_id BIGINT,type VARCHAR(10),ts DATETIME(6),deleted_at DATETIME,data JSON)")
	exec("CREATE TABLE device_data_202607 LIKE device_data_154")
	exec(`INSERT INTO device_data_154(device_id,device_config_id,type,ts,data) VALUES (42,?,'data','2026-07-01 00:00:00','{"temp":11}'),(42,?,'image','2026-07-01 00:00:00','{"cam":"index.jpg"}')`, configID, configID)
	exec(`INSERT INTO device_data_202607(device_id,device_config_id,type,ts,data) VALUES (42,?,'data','2026-07-01 01:00:00','{"temp":22}'),(42,?,'image','2026-07-01 01:00:00','{"cam":"monthly.jpg"}')`, configID, configID)
	start := statisticsTime("2026-07-01 00:00:00").UTC()
	end := start.Add(24 * time.Hour)
	for _, tc := range []struct {
		code   string
		value  float64
		image  string
		offset time.Duration
	}{
		{"", 22, "monthly.jpg", time.Hour},
		{"eco_beidou", 11, "index.jpg", 0},
		{"eco_tiantong", 11, "index.jpg", 0},
		{"zc500", 22, "monthly.jpg", time.Hour},
	} {
		t.Run(tc.code, func(t *testing.T) {
			if _, err := f.svc.DB.Exec(ctx, `UPDATE devices SET name='北斗天通测试站',product_model_id=(SELECT id FROM product_models WHERE code=$2) WHERE id=$1`, f.device, tc.code); err != nil {
				t.Fatal(err)
			}
			var metric, image platform.DataStreamBinding
			for _, original := range result.Bindings {
				bound, err := f.svc.GetActiveDataStreamBinding(ctx, original.DataStreamID)
				if err != nil || bound.ID != original.ID || bound.ProductModelCode != tc.code || string(bound.AdapterConfigJSON) != string(original.AdapterConfigJSON) {
					t.Fatalf("unexpected binding for %s: %v", tc.code, err)
				}
				if bound.PayloadType == "media" {
					image = bound
				} else {
					metric = bound
				}
			}
			data, err := runtime.QueryTelemetry(ctx, src, platform.TelemetryQuery{Binding: metric, Start: start, End: end, Limit: 20})
			if err != nil || len(data.Points) != 1 || data.Points[0].Value != tc.value {
				t.Fatalf("telemetry: %+v %v", data, err)
			}
			for _, first := range []bool{false, true} {
				rows, err := runtime.QueryTelemetryBatch(ctx, src, platform.TelemetryBatchQuery{Bindings: []platform.DataStreamBinding{metric}, Start: start, End: end, Limit: 20, FirstOnly: first})
				points := rows.Series[metric.DataStreamID].Points
				if err != nil || len(points) != 1 || points[0].Value != tc.value {
					t.Fatalf("batch first=%v: %+v %v", first, rows, err)
				}
			}
			images, err := runtime.QueryMedia(ctx, src, platform.MediaQuery{Binding: image, Start: start, End: end, Page: 1, PageSize: 10})
			if err != nil || images.Total != 1 || len(images.Items) != 1 || !strings.HasSuffix(images.Items[0].ObjectKey, tc.image) {
				t.Fatalf("images: %+v %v", images, err)
			}
			latest, err := f.svc.InspectionSampleTime(ctx, f.device, start, end)
			if err != nil || !latest.Equal(start.Add(tc.offset)) {
				t.Fatalf("inspection: %v %v", latest, err)
			}
			stats, err := f.svc.ObservationStatistics(ctx, f.device, start, end)
			if err != nil || stats.TotalRecords == nil || *stats.TotalRecords != 1 || stats.TotalImages == nil || *stats.TotalImages != 1 || stats.LastObservedAt == nil || !stats.LastObservedAt.Equal(latest) {
				t.Fatalf("statistics: %+v %v", stats, err)
			}
		})
	}
}
