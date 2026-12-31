package thcpn

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/testdb"
)

const minimalV1 = `[{"params":{"command":"01030001000295cb","contents":[{"key":"YL2","decode":"0,1,0,>4f"}],"wait_time":5}},{"params":{"command":null,"contents":[{"key":"bat2","decode":"5.0,0.0,3.61"}],"wait_time":0}}]`

func (f thcpnConfigFixture) versions(t *testing.T, want int) {
	t.Helper()
	var n int
	if err := f.mysql.QueryRowContext(t.Context(), "SELECT count(*) FROM device_config WHERE device_id=42").Scan(&n); err != nil || n != want {
		t.Fatalf("got %d source versions, want %d: %v", n, want, err)
	}
}

func (f thcpnConfigFixture) detailForEdit(t *testing.T) platform.DeviceConfigDetail {
	t.Helper()
	d, err := f.svc.GetDeviceConfig(t.Context(), f.device)
	if err != nil || d.MetadataRevision == nil {
		t.Fatalf("read editable config: %v", err)
	}
	return d
}

func (f thcpnConfigFixture) changes(t *testing.T, d platform.DeviceConfigDetail, changes ...platform.CaptureConfigChange) platform.UpdateDeviceConfigInput {
	t.Helper()
	data, image, err := CaptureConfigSpec().Patch(d.EditableConfig(), changes)
	if err != nil {
		t.Fatal(err)
	}
	return platform.UpdateDeviceConfigInput{DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: d.LatestConfig.ID,
		ExpectedMetadataRevision: d.MetadataRevision, DataJSON: data, ImageJSON: image, CapturePatch: true}
}

func TestTHCPNConfigMetadataNoDeviceWrite(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	id := f.saveSourceConfig(t, minimalV1)
	initial := f.reconcile(t, id)
	d := f.detailForEdit(t)
	in := f.changes(t, d,
		platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Fields: map[string]string{"model": "雨量计", "description": "试验区"}},
		platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Metric: 1, Fields: map[string]string{"name": "降雨量", "unit": "mm"}},
		platform.CaptureConfigChange{Section: "sensor", ItemID: "2", Metric: 1, Fields: map[string]string{"name": "电池电压", "unit": "V"}})
	in.PlatformOnly = true
	result, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || result.WriteState == nil || result.WriteState.Source != "unchanged" || result.WriteState.Device != "not_sent" || result.WriteState.Platform != "synced" || result.Config.ID != id {
		t.Fatalf("platform edit: %+v %v", result, err)
	}
	if _, err = f.svc.UpdateDeviceConfig(ctx, in); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatalf("stale platform edit %v", err)
	}
	var operations int
	if err := f.svc.DB.QueryRow(ctx, "SELECT count(*) FROM source_operations WHERE device_id=$1 AND kind='config_update'", f.device).Scan(&operations); err != nil || operations != 0 {
		t.Fatalf("source operations %d %v", operations, err)
	}
	got := f.detailForEdit(t)
	if *got.MetadataRevision != 1 || !platform.JsonSemanticallyEqual(got.EditableConfig().DataJSON, in.DataJSON) ||
		!platform.JsonSemanticallyEqual(got.LatestConfig.DataJSON, []byte(minimalV1)) || got.LatestSnapshot.ID != initial.ConfigSnapshot.ID ||
		!platform.JsonSemanticallyEqual(got.LatestSnapshot.DataJSON, []byte(minimalV1)) {
		t.Fatalf("incorrect raw snapshot or editor: %+v", got)
	}
	// An older client saving its raw view must not undo the new labels.
	raw := platform.UpdateDeviceConfigInput{DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: id,
		DataJSON: []byte(minimalV1), ImageJSON: []byte("[]"), ControlJSON: []byte("{}")}
	if _, err = f.svc.UpdateDeviceConfig(ctx, raw); err != nil {
		t.Fatal(err)
	}
	after := f.reconcile(t, id)
	if len(after.DataStreams) != 2 || len(after.Bindings) != 2 {
		t.Fatal("missing streams")
	}
	for i, want := range []string{"降雨量", "电池电压"} {
		s := after.DataStreams[i]
		if s.ID != initial.DataStreams[i].ID || after.Bindings[i].ID != initial.Bindings[i].ID || s.Name != want || s.Unit == nil || *s.Unit != []string{"mm", "V"}[i] {
			t.Fatalf("after resync: %+v", s)
		}
	}
	raw.DataJSON = []byte(strings.Replace(minimalV1, "95cb", "95cc", 1))
	raw.PlatformOnly = true
	if _, err = f.svc.UpdateDeviceConfig(ctx, raw); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatalf("guard: %v", err)
	}
	f.versions(t, 2)
	down, err := os.ReadFile("../../../../migrations/000081_thcpn_config_metadata.down.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.svc.DB.Exec(ctx, string(down)); err == nil || !strings.Contains(err.Error(), "Refusing to discard") {
		t.Fatal("rollback did not protect metadata", err)
	}
	if *f.detailForEdit(t).MetadataRevision != 1 {
		t.Fatal("rollback erased active metadata")
	}
}

func TestTHCPNMultiPortMetadataAndChannel(t *testing.T) {
	const data = `[
		{"port":"485","params":{"command":"ff030001000341d5","contents":[{"key":"t","decode":"0,0.01,40,>2u"},{"key":"h","decode":"1,0.01,0,>2u"},{"key":"s","decode":"2,0.01,0,>2u"}],"wait_time":10},"sensor":"modbusrtu","port_num":3},
		{"port":"485","params":{"command":"010300000008440c","contents":[{"key":"stemp","decode":"0,0.1,0,>2i"},{"key":"shumi","decode":"1,0.1,0,>2u"},{"key":"sal","decode":"2,1,0,>2u"},{"key":"cond","decode":"3,1,0,>2u"},{"key":"N","decode":"4,1,0,>2u"},{"key":"P","decode":"5,1,0,>2u"},{"key":"K","decode":"6,1,0,>2u"},{"key":"ph","decode":"7,0.01,0,>2u"}],"wait_time":0},"sensor":"modbusrtu","port_num":2},
		{"port":"ad","params":{"contents":[{"key":"bat","decode":"5.0,0.0,6"}],"wait_time":0},"sensor":"ad","port_num":5}
	]`
	const image = `[{"key":"key1","port":"http","port_num":4},{"key":"key2","port":"http","port_num":510},{"key":"key3","port":"http","port_num":511},{"key":"key4","port":"http","port_num":610},{"key":"key5","port":"http","port_num":630},{"key":"key6","port":"http","port_num":710},{"key":"key7","port":"http","port_num":730},{"key":"key8","port":"http","port_num":810},{"key":"key9","port":"http","port_num":830}]`
	const control = `{"misc_invl":"15 0,12","img_upload_invl":"10 8,10,14,16","data_upload_invl":"0,30 *","img_capture_invl":"10 8,10,14,16","data_capture_invl":"0,30 *"}`
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	id := f.saveSourceConfig(t, data)
	if _, err := f.mysql.ExecContext(ctx, "UPDATE device_config SET image=?,control=? WHERE id=?", image, control, id); err != nil {
		t.Fatal(err)
	}
	first := f.reconcile(t, id)
	in := f.changes(t, f.detailForEdit(t), platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Metric: 1, Fields: map[string]string{"name": "气温", "unit": "℃"}})
	in.PlatformOnly = true
	result, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || result.Config.ID != id || result.WriteState == nil || result.WriteState.Source != "unchanged" {
		t.Fatalf("metadata save: %v %+v", err, result.WriteState)
	}
	f.versions(t, 2)
	d := f.detailForEdit(t)
	if !platform.JsonSemanticallyEqual(d.LatestConfig.DataJSON, []byte(data)) || d.LatestSnapshot.ID != first.ConfigSnapshot.ID {
		t.Fatal("metadata changed wire data or snapshot")
	}
	for _, field := range []string{"port", "channel", "driver"} {
		change := platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Fields: map[string]string{field: "4"}}
		if CaptureConfigSpec().PlatformOnly([]platform.CaptureConfigChange{change}) {
			t.Fatalf("%s is a device setting", field)
		}
		probe := f.changes(t, d, change)
		probe.PlatformOnly = true
		if _, err := f.svc.UpdateDeviceConfig(ctx, probe); apperr.KindOf(err) != apperr.KindConflict {
			t.Fatalf("did not guard %s: %v", field, err)
		}
	}
	f.versions(t, 2)
	in = f.changes(t, d, platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Fields: map[string]string{"channel": "4"}})
	result, err = f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || result.WriteState == nil || result.WriteState.Source != "accepted" || result.Config.ID == id {
		t.Fatalf("port update: %v %+v", err, result.WriteState)
	}
	f.versions(t, 3)
	after := f.reconcile(t, result.Config.ID)
	want := strings.Replace(data, `"port_num":3`, `"port_num":4`, 1)
	if !platform.JsonSemanticallyEqual(after.Config.DataJSON, []byte(want)) || !platform.JsonSemanticallyEqual(after.Config.ImageJSON, []byte(image)) || !platform.JsonSemanticallyEqual(after.Config.ControlJSON, []byte(control)) {
		t.Fatalf("unexpected change: %+v", after.Config)
	}
	if len(after.DataStreams) != len(first.DataStreams) || len(after.Bindings) != len(first.Bindings) || len(after.DataStreams) < 12 || after.DataStreams[0].Name != "气温" {
		t.Fatalf("streams changed: %+v", after.DataStreams)
	}
	for i, s := range first.DataStreams {
		if s.ID != after.DataStreams[i].ID {
			t.Errorf("replaced stream %s", s.Code)
		}
	}
	for i, b := range first.Bindings {
		if b.ID != after.Bindings[i].ID {
			t.Errorf("replaced binding %s", b.ID)
		}
	}
}

func TestTHCPNMultiPortTemplateProjection(t *testing.T) {
	item := platform.SensorTemplate{Port: "ad", Driver: "ad", PortNum: 0, PortNums: []int{0, 5}, Params: map[string]any{"wait_time": 0, "contents": []any{map[string]any{"key": "bat", "decode": "5.0,0.0,6"}}}}
	want := []byte(`{"port":"ad","sensor":"ad","port_num":0,"params":{"wait_time":0,"contents":[{"key":"bat","decode":"5.0,0.0,6"}]}}`)
	if got := platform.MustJSON(ProjectTemplate(item, nil)); !platform.JsonSemanticallyEqual(got, want) {
		t.Fatalf("zero port or omitted command not preserved: %s", got)
	}
	raw := json.RawMessage(`[` + string(want) + `]`)
	m := configMetadata{Fields: map[string]metricFields{"bat": {Sensor: map[string]any{"sensor": "modbusrtu", "port": "485", "port_num": 99}}}}
	if got, err := m.project(raw); err != nil || !platform.JsonSemanticallyEqual(got, raw) {
		t.Fatalf("metadata overrode the source connection: %s %v", got, err)
	}
}

func TestTHCPNConfigMetadataMixedRecovery(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	id := f.saveSourceConfig(t, minimalV1)
	original := f.reconcile(t, id)
	d := f.detailForEdit(t)
	in := f.changes(t, d, platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Metric: 1, Fields: map[string]string{"decode": "0,2,0,>4f", "name": "雨量", "unit": "mm"}})
	in.CapturePatch = false
	in.ImageJSON = []byte("[]")
	in.ControlJSON = []byte("{}")
	if _, err := f.svc.DB.Exec(ctx, `ALTER TABLE thcpn_config_metadata ADD CONSTRAINT simulate_pg_failure CHECK (false)`); err != nil {
		t.Fatal(err)
	}
	result, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || result.WriteState == nil || result.WriteState.Source != "accepted" || result.WriteState.Platform != "failed" {
		t.Fatalf("expected partial update: %+v %v", result, err)
	}
	if _, err := f.svc.DB.Exec(ctx, "ALTER TABLE thcpn_config_metadata DROP CONSTRAINT simulate_pg_failure"); err != nil {
		t.Fatal(err)
	}
	recovered := f.reconcile(t, result.Config.ID)
	expected := strings.Replace(minimalV1, "0,1,0,>4f", "0,2,0,>4f", 1)
	if !platform.JsonSemanticallyEqual(recovered.Config.DataJSON, []byte(expected)) || recovered.DataStreams[0].Name != "雨量" ||
		recovered.DataStreams[0].ID != original.DataStreams[0].ID || recovered.Bindings[0].ID != original.Bindings[0].ID {
		t.Fatalf("mixed save recovery %s %+v", recovered.Config.DataJSON, recovered.DataStreams)
	}
	f.reconcile(t, result.Config.ID)
	if *f.detailForEdit(t).MetadataRevision != 1 {
		t.Fatal("pending metadata applied twice")
	}
	f.versions(t, 3)
}

func TestTHCPNConfigMetadataLegacyLayouts(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	for _, tc := range []struct {
		raw, id string
		metric  int
	}{
		{`{"legacy_temp":{"desc":"旧名称","unit":"°C","other":5},"cam":{"type":"image","desc":"照片"}}`, "legacy:legacy_temp", 0},
		{`[{"port":"485","params":{"contents":[{"key":"legacy_temp","decode":"test","info":{"index":1,"name":"旧名称","unit":"°C","extension":42}}]}}]`, "1", 1},
	} {
		id := f.saveSourceConfig(t, tc.raw)
		initial := f.reconcile(t, id)
		in := f.changes(t, f.detailForEdit(t), platform.CaptureConfigChange{Section: "sensor", ItemID: tc.id, Metric: tc.metric, Fields: map[string]string{"name": "名称 " + tc.id, "unit": ""}})
		result, err := f.svc.UpdateDeviceConfig(ctx, in)
		if err != nil || result.WriteState == nil || result.WriteState.Source != "unchanged" {
			t.Fatalf("legacy edit %v %+v", err, result)
		}
		updated := f.reconcile(t, id)
		if !platform.JsonSemanticallyEqual(updated.Config.DataJSON, []byte(tc.raw)) {
			t.Fatalf("mutated legacy %s", updated.Config.DataJSON)
		}
		for i, s := range updated.DataStreams {
			if s.ID != initial.DataStreams[i].ID || (s.Code == "legacy_temp" && (s.Name != "名称 "+tc.id || s.Unit != nil)) || (s.Code == "cam" && s.Name != "照片") {
				t.Fatalf("legacy: %+v", s)
			}
		}
	}
	f.versions(t, 3)
}

func TestTHCPNTemplateSplitsProtocolAndPlatformMetrics(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx, svc := t.Context(), newTestService(db)
	params := map[string]any{"wait_time": 0, "command": nil, "contents": []any{
		map[string]any{"key": "bat2", "decode": "5.0,0.0,3.61", "info": map[string]any{"name": "电池电压", "unit": "V", "index": 0}, "extension": "keep"},
	}}
	if _, err := db.Exec(ctx, `INSERT INTO standard_metrics (code,name,unit,short_key) VALUES ('battery_voltage','电池电压','V','bat')`); err != nil {
		t.Fatal(err)
	}
	in := platform.SensorTemplateWriteInput{ActorID: testdb.Admin(t, db), SensorType: "电压采集", Port: "ad", Driver: "ad", PortNum: 5, Params: params}
	in.Metrics = []map[string]any{{"key": "bat2", "name": "电池电压", "standard_code": "battery_voltage"}}
	in.Variants = SourceTemplateVariant(in)
	item, err := svc.CreateSensorTemplate(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	if len(item.Metrics) != 1 || item.Metrics[0].Name != "电池电压" || item.Metrics[0].Unit != "V" || item.Metrics[0].Decode != "5.0,0.0,3.61" {
		t.Fatalf("missing template fields: %+v", item)
	}
	wire := []byte(`{"port":"ad","sensor":"ad","port_num":5,"params":{"command":null,"wait_time":0,"contents":[{"key":"bat2","decode":"5.0,0.0,3.61","extension":"keep"}]}}`)
	if !platform.JsonSemanticallyEqual(platform.MustJSON(item.ConfigEntry), wire) {
		t.Fatalf("wire contains platform info: %s", platform.MustJSON(item.ConfigEntry))
	}
	var protocol, metrics, variant []byte
	if err := db.QueryRow(ctx, `SELECT t.params,t.metrics,v.config->'params' FROM sensor_templates t JOIN sensor_template_variants v ON v.template_id=t.id WHERE t.id=$1`, item.ID).Scan(&protocol, &metrics, &variant); err != nil {
		t.Fatal(err)
	}
	if !platform.JsonSemanticallyEqual(protocol, variant) || strings.Contains(string(protocol), "电池") || strings.Contains(string(metrics), "decode") || strings.Contains(string(metrics), "extension") {
		t.Fatalf("unexpected storage %s %s %s", protocol, metrics, variant)
	}
	// Updating a template cannot alter the copy already used by a device.
	in.Metrics = []map[string]any{{"key": "bat2", "name": "电压", "standard_code": "battery_voltage"}}
	renamed, err := svc.UpdateSensorTemplate(ctx, item.ID, in)
	if err != nil || renamed.Metrics[0].Name != "电压" || renamed.Metrics[0].Unit != "V" || !platform.JsonSemanticallyEqual(platform.MustJSON(renamed.ConfigEntry), wire) {
		t.Fatalf("platform template edit: %v %+v", err, renamed)
	}
}

func TestTHCPNTemplateLegacyFlatLabels(t *testing.T) {
	params := map[string]any{"contents": []any{map[string]any{"key": "a", "name": "温度", "unit": "℃", "vendor": "x", "decode": "01"}}}
	in := platform.SensorTemplateWriteInput{Port: "485", Driver: "modbusrtu", Params: params, Metrics: []map[string]any{{"key": "a", "name": "气温"}}}
	in.Variants = SourceTemplateVariant(in)
	if err := SplitTemplate(&in); err != nil {
		t.Fatal(err)
	}
	if !platform.JsonSemanticallyEqual(platform.MustJSON(in.Params), []byte(`{"contents":[{"key":"a","decode":"01","vendor":"x"}]}`)) {
		t.Fatal(in.Params)
	}
	info := platform.SensorMetricsFromMaps(in.Metrics)[0]
	if info.Name != "气温" || info.Unit != "℃" {
		t.Fatal(info)
	}
}

func TestTHCPNMetadataMigration(t *testing.T) {
	db := testdb.Open(t, 80)
	testdb.ApplyRange(t, db, 80, 81)
	testdb.Apply(t, db, "../../../../migrations/000081_thcpn_config_metadata.down.sql")
	testdb.ApplyAfter(t, db, 80)
}

func TestTHCPNSplitMetadataPreservesExtensions(t *testing.T) {
	old := json.RawMessage(`[{"sensorType":"old","port":"485","params":{"command":null,"wait_time":0,"other":9007199254740993,"contents":[{"key":"a","info":{"name":"old","unit":"cm","extra":"x"}}]}}]`)
	edit := json.RawMessage(`[{"params":{"command":null,"wait_time":0,"other":9007199254740993,"contents":[{"key":"a","info":{"name":"new","extra":"x"}},{"key":"b","info":{"name":"newB"}}]}}]`)
	m := configMetadata{Fields: map[string]metricFields{}}
	wire, changed, err := m.split(old, edit, true)
	want := strings.Replace(string(old), `}}]`, `}},{"key":"b"}]`, 1)
	if err != nil || len(changed) != 2 || !platform.JsonSemanticallyEqual(wire, []byte(want)) || !strings.Contains(string(wire), "9007199254740993") {
		t.Fatalf("split: %v %s expected %s changed %v", err, wire, want, changed)
	}
}

func TestTHCPNCopyLegacySensorKeepsOldWireOnly(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	old := `{"id":51,"created_at":"2022-01-02","sensorType":"土温仪","port":"485","sensor":"modbusrtu","port_num":0,"params":{"command":"010300000002C40B","wait_time":0,"contents":[{"key":"tmp1","decode":"a","info":{"name":"土温","unit":"C","max":55}}]}}`
	version := f.saveSourceConfig(t, "["+old+"]")
	first := f.reconcile(t, version)
	clone := strings.NewReplacer("tmp1", "tmp2", "010300000002C40B", "020300000002C438").Replace(old)
	in := platform.UpdateDeviceConfigInput{DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: version,
		ExpectedMetadataRevision: f.detailForEdit(t).MetadataRevision, DataJSON: []byte("[" + old + "," + clone + "]"), ImageJSON: []byte("[]"), ControlJSON: []byte("{}")}
	result, err := f.svc.UpdateDeviceConfig(ctx, in)
	expected := "[" + old + `,{"port":"485","sensor":"modbusrtu","port_num":0,"params":{"command":"020300000002C438","wait_time":0,"contents":[{"key":"tmp2","decode":"a"}]}}]`
	if err != nil || !platform.JsonSemanticallyEqual(result.Config.DataJSON, []byte(expected)) || len(result.DataStreams) != 2 ||
		result.DataStreams[0].ID != first.DataStreams[0].ID || result.DataStreams[1].Name != "土温" {
		t.Fatalf("copied template fields leaked or original changed: %s %v", result.Config.DataJSON, err)
	}
	d := f.detailForEdit(t)
	in.ExpectedConfigID = d.LatestConfig.ID
	in.ExpectedMetadataRevision = d.MetadataRevision
	in.PlatformOnly = true
	in.DataJSON = []byte(strings.Replace(string(d.EditableConfig().DataJSON), "土温仪", "新型号", 1))
	result, err = f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || result.WriteState == nil || result.WriteState.Source != "unchanged" {
		t.Fatalf("model-only change: %+v %v", result, err)
	}
	f.versions(t, 3)
}

func TestTHCPNDuplicateLegacyKeysCannotMisattributeLabels(t *testing.T) {
	old := json.RawMessage(`[{"port_num":1,"params":{"contents":[{"key":"x","info":{"name":"A"}}]}},{"port_num":2,"params":{"contents":[{"key":"x","info":{"name":"B"}}]}},{"params":{"contents":[{"key":"y"}]}}]`)
	m := configMetadata{Fields: map[string]metricFields{}}
	edit := strings.Replace(string(old), `"key":"y"`, `"key":"y","info":{"name":"Y"}`, 1)
	wire, changed, err := m.split(old, []byte(edit), true)
	if err != nil || !platform.JsonSemanticallyEqual(wire, old) || len(changed) != 1 || changed[0] != "y" {
		t.Fatal(string(wire), changed, err)
	}
	_, _, err = m.split(old, []byte(strings.Replace(edit, `"B"`, `"new"`, 1)), true)
	if apperr.KindOf(err) != apperr.KindConflict {
		t.Fatalf("ambiguous edit: %v", err)
	}
}
