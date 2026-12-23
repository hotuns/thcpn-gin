package thcpn

import (
	"strings"
	"testing"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
)

func TestTHCPNConnectionAliasesDoNotRewriteNativeData(t *testing.T) {
	const old = `[{"sensor_id":7,"hardware_interface_type":"485","software_interface_type":"modbusrtu","hardware_interface_channel":1,"allowed_hardware_interface_channels":[1,2],"params":{"command":"01030001000295cb","contents":[{"key":"YL2","decode":"0,1,0,>4f"}],"wait_time":5}}]`
	const display = `[{"port":"485","sensor":"modbusrtu","port_num":1,"params":{"command":"01030001000295cb","contents":[{"key":"YL2","decode":"0,1,0,>4f"}],"wait_time":5}}]`
	ctx := t.Context()
	f := newTHCPNConfigTestDevice(t)
	id := f.saveSourceConfig(t, old)
	before := f.reconcile(t, id)
	d := f.detailForEdit(t)
	if !platform.JsonSemanticallyEqual(d.EditableConfig().DataJSON, []byte(display)) || !platform.JsonSemanticallyEqual(d.LatestConfig.DataJSON, []byte(old)) {
		t.Fatalf("source or displayed connection changed: %s %s", d.EditableConfig().DataJSON, d.LatestConfig.DataJSON)
	}
	in := f.changes(t, d, platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Metric: 1, Fields: map[string]string{"name": "降雨量"}})
	in.PlatformOnly = true
	renamed, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || renamed.Config.ID != id || !platform.JsonSemanticallyEqual(renamed.Config.DataJSON, []byte(old)) {
		t.Fatalf("renaming rewrote a legacy connection: %s %v", renamed.Config.DataJSON, err)
	}
	f.versions(t, 2)
	in = f.changes(t, f.detailForEdit(t), platform.CaptureConfigChange{Section: "sensor", ItemID: "1", Fields: map[string]string{"channel": "2"}})
	saved, err := f.svc.UpdateDeviceConfig(ctx, in)
	want := strings.Replace(display, `"port_num":1`, `"port_num":2`, 1)
	if err != nil || saved.WriteState == nil || saved.WriteState.Platform != "synced" || !platform.JsonSemanticallyEqual(saved.Config.DataJSON, []byte(want)) {
		t.Fatalf("connection was not saved with the short names: %s %v", saved.Config.DataJSON, err)
	}
	f.versions(t, 3)
	after := f.reconcile(t, saved.Config.ID)
	if before.DataStreams[0].ID != after.DataStreams[0].ID || before.Bindings[0].ID != after.Bindings[0].ID || after.DataStreams[0].Name != "降雨量" {
		t.Fatal("connection edit lost the measurement label or historical binding")
	}
}

func TestTHCPNCameraAndSensorLabelsStaySeparate(t *testing.T) {
	const sensors = `[{"port":"uart","sensor":"rain","port_num":0,"params":{"contents":[{"key":"rain"}],"wait_time":0}}]`
	const images = `[{"port":"http","port_num":710,"key":"rain"}]`
	const control = `{"s_poweron":100}`
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	in := platform.UpdateDeviceConfigInput{DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: 7, DataJSON: []byte(sensors),
		ImageJSON: []byte(`[{"port":"http","port_num":710,"key":"rain","name":"全景","desc":"北侧","sensorType":"相机","port_nums":[710]}]`), ControlJSON: []byte(control)}
	first, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || first.WriteState == nil || first.WriteState.Platform != "synced" || !platform.JsonSemanticallyEqual(first.Config.DataJSON, []byte(sensors)) ||
		!platform.JsonSemanticallyEqual(first.Config.ImageJSON, []byte(images)) || !platform.JsonSemanticallyEqual(first.Config.ControlJSON, []byte(control)) {
		t.Fatalf("unexpected protocol on create: %s %s %v", first.Config.DataJSON, first.Config.ImageJSON, err)
	}
	d := f.detailForEdit(t)
	if !strings.Contains(string(d.EditableConfig().ImageJSON), "全景") || len(first.DataStreams) != 2 || first.DataStreams[1].Name != "全景" {
		t.Fatalf("missing camera label: %s", d.EditableConfig().ImageJSON)
	}
	changes := []platform.CaptureConfigChange{
		{Section: "sensor", ItemID: "1", Metric: 1, Fields: map[string]string{"name": "雨量", "unit": "mm"}},
		{Section: "camera", ItemID: "channel:1", Fields: map[string]string{"name": "田间全景", "model": "相机 A", "description": "南侧"}},
	}
	if !CaptureConfigSpec().PlatformOnly(changes) {
		t.Fatal("camera labels should be platform-only")
	}
	in = f.changes(t, d, changes...)
	in.PlatformOnly = true
	result, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || result.Config.ID != first.Config.ID || result.WriteState == nil || result.WriteState.Device != "not_sent" {
		t.Fatalf("platform edit %v %+v", err, result.WriteState)
	}
	f.versions(t, 2)
	after := f.reconcile(t, first.Config.ID)
	if len(after.DataStreams) != 2 || after.DataStreams[0].Name != "雨量" || after.DataStreams[1].Name != "田间全景" ||
		after.DataStreams[1].ID != first.DataStreams[1].ID || after.Bindings[1].ID != first.Bindings[1].ID {
		t.Fatalf("labels collided after reconciliation: %+v", after.DataStreams)
	}
	d = f.detailForEdit(t)
	if !platform.JsonSemanticallyEqual(d.LatestSnapshot.ImageJSON, []byte(images)) || !strings.Contains(string(d.EditableImageJSON), "南侧") {
		t.Fatal("native snapshot and editor were mixed")
	}
	in = f.changes(t, d, platform.CaptureConfigChange{Section: "camera", ItemID: "channel:1", Fields: map[string]string{"channel": "730"}})
	in.PlatformOnly = true
	if _, err = f.svc.UpdateDeviceConfig(ctx, in); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("missing protocol guard", err)
	}
	in.PlatformOnly = false
	result, err = f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || !platform.JsonSemanticallyEqual(result.Config.DataJSON, []byte(sensors)) ||
		!platform.JsonSemanticallyEqual(result.Config.ImageJSON, []byte(strings.Replace(images, "710", "730", 1))) ||
		!platform.JsonSemanticallyEqual(result.Config.ControlJSON, []byte(control)) {
		t.Fatalf("camera port edit changed other settings: %s %s %v", result.Config.DataJSON, result.Config.ImageJSON, err)
	}
	f.versions(t, 3)
}

func TestTHCPNEmptySectionsAreEditableWithoutCreatingAVersion(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	row, err := f.mysql.ExecContext(t.Context(), `INSERT INTO device_config(device_id,data,image,control) VALUES(42,'{}','{}','{}')`)
	if err != nil {
		t.Fatal(err)
	}
	id, err := row.LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	detail := f.detailForEdit(t)
	editor := detail.EditableConfig()
	if string(editor.DataJSON) != "[]" || string(editor.ImageJSON) != "[]" {
		t.Fatal("an empty station must have editable channel lists")
	}
	result, err := f.svc.UpdateDeviceConfig(t.Context(), platform.UpdateDeviceConfigInput{
		DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: id, ExpectedMetadataRevision: detail.MetadataRevision,
		DataJSON: editor.DataJSON, ImageJSON: editor.ImageJSON, ControlJSON: editor.ControlJSON, PlatformOnly: true,
	})
	if err != nil || result.Config.ID != id || string(result.Config.DataJSON) != "{}" || string(result.Config.ImageJSON) != "{}" {
		t.Fatalf("a no-op changed the original empty configuration: %v", err)
	}
	f.versions(t, 2)
}

func TestTHCPNCameraKeyByteLimit(t *testing.T) {
	m := configMetadata{Fields: map[string]metricFields{}}
	valid := []byte(`[{"key":"相机01","port":"http","port_num":0}]`)
	long := []byte(`[{"key":"相机001","port":"http","port_num":0}]`)
	if _, _, err := m.splitImages(nil, valid, true); err != nil {
		t.Fatal(err)
	}
	if _, _, err := m.splitImages(valid, long, true); apperr.KindOf(err) != apperr.KindInvalidArgument {
		t.Fatalf("accepted a new key longer than 8 bytes: %v", err)
	}
	renamed := []byte(`[{"key":"相机001","port":"http","port_num":0,"name":"旧相机"}]`)
	if wire, _, err := m.splitImages(long, renamed, true); err != nil || !platform.JsonSemanticallyEqual(wire, long) {
		t.Fatalf("legacy key was not preserved: %s, %v", wire, err)
	}
}

func TestTHCPNRejectsNewSensorWithoutConnection(t *testing.T) {
	m := configMetadata{Fields: map[string]metricFields{}}
	for _, raw := range []string{minimalV1, `[{"port":"485","sensor":"modbusrtu","params":{"contents":[{"key":"t"}]}}]`, `[{"port":"ad","port_num":5,"params":{"contents":[{"key":"bat"}]}}]`, `[{"params":{}}]`} {
		if _, _, err := m.split([]byte("[]"), []byte(raw), true); apperr.KindOf(err) != apperr.KindInvalidArgument {
			t.Fatalf("incomplete new sensor accepted: %s %v", raw, err)
		}
	}
	if err := SplitTemplate(&platform.SensorTemplateWriteInput{Params: map[string]any{"contents": []any{map[string]any{"key": "a"}}}}); apperr.KindOf(err) != apperr.KindInvalidArgument {
		t.Fatalf("incomplete template accepted: %v", err)
	}
}
