package thcpn

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/datastream"
	"thcpn-gin/internal/standardmetric"
	"thcpn-gin/internal/testdb"
)

func TestRegisterReadCRCOrder(t *testing.T) {
	for _, tc := range []struct{ order, wire, moved string }{
		{"", "010300000002C40B", "020300000002C438"},
		{crcLowHigh, "010300000002C40B", "020300000002C438"},
		{crcHighLow, "0103000000020BC4", "02030000000238C4"},
	} {
		read := RegisterRead{Address: 1, Function: 3, Count: 2, CRCOrder: tc.order}
		params, native := map[string]any{}, map[string]any{}
		config := map[string]any{"port": "485", "driver": "modbusrtu", "modbus_read": read, "params": native}
		if err := compileCommand(config, params); err != nil || params["command"] != tc.wire || native["command"] != tc.wire || len(native) != 1 {
			t.Fatal(tc.order, params, native, err)
		}
		parsed, ok := parseRegisterRead(strings.ToLower(tc.wire), "")
		if !ok {
			t.Fatal("failed to infer CRC order", tc)
		}
		parsed.Address = 2
		if got, err := parsed.Command(); err != nil || got != tc.moved {
			t.Fatal("address change lost CRC order", tc, got, err)
		}
	}
	if _, err := (RegisterRead{Address: 1, Function: 3, Count: 2, CRCOrder: "unknown"}).Command(); err == nil {
		t.Fatal("unknown CRC order accepted")
	}
	if _, ok := parseRegisterRead("010300000002C40B", crcHighLow); ok {
		t.Fatal("conflicting order accepted")
	}
	const symmetric = "0103083E0002A7A7"
	if _, ok := parseRegisterRead(symmetric, ""); ok {
		t.Fatal("ambiguous order accepted for deduplication")
	}
	if read, ok := parseRegisterRead(symmetric, crcHighLow); !ok || read.CRCOrder != crcHighLow {
		t.Fatal("explicit order lost", read)
	}
}

func TestSensorCommandPreservedOutsideRegisterRead(t *testing.T) {
	for _, cmd := range []string{"0006010700003826", "010F0013000A02CD0172CB", "aa5510ff", "0"} {
		port, driver := "485", "modbusrtu"
		if cmd == "0" {
			port, driver = "sdi", "sdi12"
		}
		params := map[string]any{"command": cmd, "contents": []any{map[string]any{"key": "test", "decode": "0,1,0,>2u"}}}
		input := platform.SensorTemplateWriteInput{Port: port, Driver: driver, Params: params}
		input.Variants = SourceTemplateVariant(input)
		if err := ValidateTemplate(input.Variants["thcpn"], input.Params, map[string]bool{"test": true}); err != nil {
			t.Fatal(err)
		}
		if err := SplitTemplate(&input); err != nil {
			t.Fatal(err)
		}
		entry := ProjectTemplate(platform.SensorTemplate{Port: port, Driver: driver, Params: input.Params}, nil)
		if entry["params"].(map[string]any)["command"] != cmd {
			t.Fatalf("command changed in projection: %v", entry)
		}
		if _, ok := parseRegisterRead(cmd, ""); ok {
			t.Fatal("non-register request eligible for template merge", cmd)
		}
	}
}

func TestRegisterReadVendorAddresses(t *testing.T) {
	for addr := 0; addr <= 255; addr++ {
		for _, order := range []string{crcLowHigh, crcHighLow} {
			r := RegisterRead{Address: byte(addr), Function: 3, Register: 1, Count: 3, CRCOrder: order}
			cmd, err := r.Command()
			if err != nil {
				t.Fatal(err)
			}
			if got, ok := parseRegisterRead(cmd, order); !ok || got != r {
				t.Fatal("round-trip changed request", r, got, cmd)
			}
			if addr == 255 && order == crcLowHigh && cmd != "FF030001000341D5" {
				t.Fatal("unexpected vendor frame", cmd)
			}
		}
	}
	for _, port := range []string{"485", "RS-485", "rs485", "RS 485"} {
		native := map[string]any{}
		const original = "ff 03 00 01 00 03 41 d5"
		params := map[string]any{"command": original}
		read := map[string]any{"address": 255, "function": 3, "register": 1, "count": 3}
		config := map[string]any{"port": port, "driver": "vendor", "modbus_read": read, "params": native}
		if err := compileCommand(config, params); err != nil || params["command"] != original || native["command"] != original {
			t.Fatal("original request changed", params, native, err)
		}
		read["address"] = 0
		if err := compileCommand(config, params); err != nil || !strings.HasPrefix(params["command"].(string), "000300010003") {
			t.Fatal("explicit zero address", err, params)
		}
		for _, invalid := range []any{nil, -1, 256, 1.5} {
			read["address"] = invalid
			if err := compileCommand(config, params); err == nil {
				t.Fatal("accepted invalid address", invalid)
			}
		}
		delete(read, "address")
		if err := compileCommand(config, params); err == nil {
			t.Fatal("missing address was treated as zero")
		}
		delete(config, "modbus_read")
		params["command"] = "ff03000100030000"
		if err := compileCommand(config, params); err != nil || params["command"] != "ff03000100030000" {
			t.Fatal("raw frame was silently repaired", err, params)
		}
	}
}

func TestReadFrameAndKeyConstraints(t *testing.T) {
	for i, command := range []string{"010300000002C40B", "020300000002C438", "030300000002C5E9"} {
		frame, ok := parseRegisterRead(command, "")
		if !ok || frame.Address != byte(i+1) {
			t.Fatalf("cannot decode %s", command)
		}
		got, err := frame.Command()
		if err != nil || got != command {
			t.Fatal(got, err)
		}
	}
	for _, command := range []string{"010300000002C400", "010300000002", "custom", "010300000002C40B11"} {
		if _, ok := parseRegisterRead(command, ""); ok {
			t.Fatal("recognized an unsupported frame", command)
		}
	}
	for _, r := range []RegisterRead{{1, 6, 0, 1, ""}, {1, 4, 65535, 2, ""}, {1, 4, 0, 126, ""}} {
		if _, err := r.Command(); err == nil {
			t.Fatal("invalid register request", r)
		}
	}
	for _, k := range []string{"12345678", "pm2.5", "wind_sp", "土温01"} {
		if err := validateKey(k); err != nil {
			t.Fatal(k, err)
		}
	}
	for _, k := range []string{"123456789", "土壤温", "土温012", " a", ""} {
		if err := validateKey(k); err == nil {
			t.Fatal("invalid key accepted", k)
		}
	}
	for _, legacy := range []string{`{"legacy_temp":{"desc":"old"}}`, `[{"params":{"contents":[{"key":"legacy_temp","info":{"name":"old"}}]}}]`} {
		if err := validateSensorChange([]byte(legacy), []byte(strings.Replace(legacy, "old", "renamed", 1)), nil); err != nil {
			t.Fatal("cannot preserve legacy key", err)
		}
		if err := validateSensorChange([]byte(legacy), []byte(strings.Replace(legacy, "legacy_temp", "new_long_key", 1)), nil); err == nil {
			t.Fatal("new overlength key accepted")
		}
	}
	for _, data := range []string{`{"土壤温":{}}`, `[{"params":{"contents":[{"key":"abcdefghi"}]}}]`,
		`[{"params":{"contents":[{"key":"aa","standard_code":"air_temp"}]}}]`,
		`[{"params":{"contents":[{"key":"aa"}]}},{"params":{"contents":[{"key":"aa"}]}}]`} {
		if err := validateSensorChange(nil, []byte(data), nil); apperr.KindOf(err) != apperr.KindInvalidArgument {
			t.Fatal("invalid payload accepted", data, err)
		}
	}
}

func TestRecoverTHCPNObservationAfterPartialWrite(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	source := f.reconcile(t, 7).DataSourceID
	data := json.RawMessage(`[{"params":{"contents":[{"key":"key1","info":{"name":"温度","unit":"C"}}]}}]`)
	pending := func(key, code string) {
		t.Helper()
		_, err := f.svc.BeginSourceOperation(ctx, source, &f.device, "config_update", "partial", map[string]any{
			"expected_config_id": 7, "data": json.RawMessage(strings.Replace(string(data), "key1", key, 1)), "image": []any{}, "control": map[string]any{},
			"observations": []standardmetric.Default{{Key: "key1", Details: standardmetric.Details{Code: code}}},
		}, f.actor)
		if err != nil {
			t.Fatal(err)
		}
	}
	pending("key1", "air_temp")
	pending("other", "soil_temp")
	version := f.saveSourceConfig(t, string(data))
	saved := f.reconcile(t, version)
	if len(saved.DataStreams) != 1 {
		t.Fatal("lost stream", saved.DataStreams)
	}
	stream := saved.DataStreams[0].ID
	f.reconcile(t, version)
	var code string
	var revision int
	if err := f.svc.DB.QueryRow(ctx, `SELECT standard_code,revision FROM stream_observations WHERE stream_id=$1`, stream).Scan(&code, &revision); err != nil || code != "air_temp" || revision != 1 {
		t.Fatal(code, revision, err)
	}
}

func TestSensorPositionsPreserveLegacyWireConfig(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	old := `[{"params":{"contents":[{"key":"legacy_temp","info":{"name":"温度","unit":"°C"}}]}}]`
	previous := f.reconcile(t, f.saveSourceConfig(t, old))
	// Keep the old wire key (already longer than 8 bytes) and add a second measurement.
	raw := strings.Replace(old, "}}]", `}},{"key":"sw","info":{"name":"水分","unit":"%"}}]`, 1)
	depth := 20.0
	input := platform.UpdateDeviceConfigInput{
		DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: previous.ConfigSnapshot.ExternalConfigID,
		DataJSON: []byte(raw), ImageJSON: []byte("[]"), ControlJSON: []byte("{}"),
		Observations: []standardmetric.Default{{Key: "sw", Details: standardmetric.Details{Code: "soil_water", Position: "板后", Depth: &depth}}},
	}
	saved, err := f.svc.UpdateDeviceConfig(ctx, input)
	if err != nil || len(saved.DataStreams) != 2 || saved.WriteState == nil || saved.WriteState.Platform != "synced" {
		t.Fatalf("unexpected config save: %+v %v", saved.WriteState, err)
	}
	streams := datastream.NewService(f.svc.DB)
	first := previous.DataStreams[0]
	temperature, err := streams.Get(ctx, first.ID)
	if err != nil || temperature.Code != "legacy_temp" || temperature.Unit == nil {
		t.Fatal(temperature, err)
	}
	// Editing only the temperature position must leave the new moisture default intact.
	other := 10.0
	change := datastream.FieldChange{ID: first.ID, Code: temperature.Code, Name: temperature.Name, Unit: *temperature.Unit,
		Details: standardmetric.Details{Position: "板后", Depth: &other}}
	entry := audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &f.actor, Action: "data_stream.observation", ResourceType: "data_stream", Result: audit.ResultSuccess}
	if err := streams.SaveFields(ctx, []datastream.FieldChange{change}, entry); err != nil {
		t.Fatal(err)
	}
	f.reconcile(t, saved.Config.ID)
	for _, s := range saved.DataStreams {
		observed, err := streams.Get(ctx, s.ID)
		if err != nil {
			t.Fatal(err)
		}
		o := observed.Observation
		if o == nil || o.Position != "板后" || o.Depth == nil {
			t.Fatalf("missing observation for %s: %+v", s.Code, o)
		}
		if s.ID == first.ID {
			if *o.Depth != 10 || o.Code != "" || o.Origin != "manual" {
				t.Fatal("legacy position", o)
			}
		} else if s.Code != "sw" || s.Name != "水分" || s.Unit == nil || *s.Unit != "%" || *o.Depth != 20 || o.Code != "soil_water" {
			t.Fatal("new position", o)
		}
	}
	var count int
	var same bool
	// Preserve the exact legacy entry; a newly added metric only carries its native fields.
	wire := strings.Replace(old, "}}]", `}},{"key":"sw"}]`, 1)
	if err := f.mysql.QueryRowContext(ctx, `SELECT COUNT(*), MAX(id)=? AND SUM(data=CAST(? AS JSON))=1 FROM device_config WHERE device_id=42`, saved.Config.ID, wire).Scan(&count, &same); err != nil || count != 3 || !same {
		t.Fatalf("wire payload or version changed: %d, %v, %v", count, same, err)
	}
}

func TestRegisterTemplateMerging(t *testing.T) {
	db := testdb.Open(t, 0)
	admin, ctx, svc := testdb.Admin(t, db), t.Context(), newTestService(db)
	mk := func(address byte, key, code string) (platform.SensorTemplate, error) {
		params := map[string]any{"command": "", "contents": []any{map[string]any{"key": key, "info": map[string]any{"name": "温度"}}}}
		input := platform.SensorTemplateWriteInput{ActorID: admin, SensorType: "TH-01", Port: "485", Driver: "modbusrtu", Params: params, Metrics: []map[string]any{{"key": key, "name": "温度", "standard_code": code}}}
		input.Variants = SourceTemplateVariant(input)
		read := RegisterRead{Address: address, Function: 3, Count: 2}
		if address == 4 {
			read.CRCOrder = crcHighLow
		}
		input.Variants["thcpn"]["modbus_read"] = read
		return svc.CreateSensorTemplate(ctx, input)
	}
	if _, err := mk(1, "土壤温", "soil_temp"); err == nil {
		t.Fatal("overlong key")
	}
	if _, err := mk(1, "t", "missing"); err == nil {
		t.Fatal("unknown standard")
	}
	var items []platform.SensorTemplate
	for i, code := range []string{"air_temp", "air_temp", "soil_temp", "air_temp"} {
		x, err := mk(byte(i+1), "t", code)
		if err != nil {
			t.Fatal(err)
		}
		if x.Metrics[0].StandardCode != code || strings.Contains(string(platform.MustJSON(x.ConfigEntry)), "standard_code") {
			t.Fatal(x)
		}
		items = append(items, x)
	}
	// Historical lists of possible ports no longer distinguish identical templates.
	if _, err := db.Exec(ctx, `UPDATE sensor_templates SET port_nums='[0,1,3]' WHERE id=$1`, items[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `UPDATE sensor_template_variants SET config=config || '{"port_nums":[0,1,3]}' WHERE template_id=$1`, items[0].ID); err != nil {
		t.Fatal(err)
	}
	old, err := svc.GetSensorTemplate(ctx, items[0].ID)
	if err != nil || !old.Valid || old.PortNum != 0 || len(old.PortNums) != 0 || old.Variants["thcpn"]["port_nums"] != nil {
		t.Fatalf("legacy port list affected template: %+v, %v", old, err)
	}
	groups, err := svc.DuplicateTemplates(ctx)
	if err != nil || len(groups) != 1 || len(groups[0]) != 2 || groups[0][1].Command != "020300000002C438" {
		t.Fatal(groups, err)
	}
	group := groups[0]
	in := []MergeSelection{{group[0].ID, group[0].UpdatedAt}, {group[1].ID, group[1].UpdatedAt}}
	entry := audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &admin, Result: audit.ResultSuccess, Action: "sensor_template.merge", ResourceType: "sensor_template"}
	stale := append([]MergeSelection(nil), in...)
	stale[0].UpdatedAt = stale[0].UpdatedAt.Add(-1)
	if err := svc.MergeTemplates(ctx, in[0].ID, stale, entry); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal(err)
	}
	if err := svc.MergeTemplates(ctx, in[0].ID, in, entry); err != nil {
		t.Fatal(err)
	}
	for i, v := range items {
		x, err := svc.GetSensorTemplate(ctx, v.ID)
		if err != nil || (x.Status == "disabled") != (i == 1) || x.Params["command"] != v.Params["command"] {
			t.Fatal(x, err)
		}
	}
	if err := svc.MergeTemplates(ctx, in[0].ID, in, entry); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("replayed merge", err)
	}
}

func TestTHCPNMetadataStaysLocalAndPreservesHistory(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	depth := 20.0
	in := platform.UpdateDeviceConfigInput{DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: 7, DataJSON: []byte(`[{"params":{"contents":[{"key":"土壤温"}]}}]`), ImageJSON: []byte("[]"), ControlJSON: []byte("{}")}
	if _, err := f.svc.UpdateDeviceConfig(ctx, in); apperr.KindOf(err) != apperr.KindInvalidArgument {
		t.Fatal(err)
	}
	data := `[{"port":"485","sensor":"modbusrtu","port_num":3,"params":{"command":"010300000002C40B","wait_time":0,"contents":[{"key":"key1","info":{"name":"板后土壤水分","unit":"%"}}]}}]`
	in.DataJSON = json.RawMessage(data)
	in.Observations = []standardmetric.Default{{Key: "key1", Details: standardmetric.Details{Code: "soil_water", Position: "板后", Depth: &depth}}}
	saved, err := f.svc.UpdateDeviceConfig(ctx, in)
	if err != nil || len(saved.DataStreams) != 1 || len(saved.Bindings) != 1 {
		t.Fatal(saved.Warnings, err)
	}
	var raw string
	var id int64
	if err := f.mysql.QueryRowContext(ctx, "SELECT id,data FROM device_config ORDER BY id DESC LIMIT 1").Scan(&id, &raw); err != nil || id != 8 || strings.Contains(raw, "soil_water") || strings.Contains(raw, "standard_code") || strings.Contains(raw, "depth_cm") {
		t.Fatal(id, raw, err)
	}
	stream := saved.DataStreams[0].ID
	var code string
	var storedDepth float64
	if err := f.svc.DB.QueryRow(ctx, `SELECT standard_code,depth_cm FROM stream_observations WHERE stream_id=$1`, stream).Scan(&code, &storedDepth); err != nil || code != "soil_water" || storedDepth != 20 {
		t.Fatal(code, storedDepth, err)
	}
	f.reconcile(t, f.saveSourceConfig(t, `{"legacy_long_key":{"desc":"历史指标"}}`))
	restored := f.reconcile(t, f.saveSourceConfig(t, data))
	if len(restored.DataStreams) != 1 || restored.DataStreams[0].ID != stream || restored.Bindings[0].ID != saved.Bindings[0].ID {
		t.Fatal("legacy stream identity lost")
	}
	var still uuid.UUID
	if err := f.svc.DB.QueryRow(ctx, `SELECT stream_id FROM stream_observations WHERE standard_code='soil_water'`).Scan(&still); err != nil || still != stream {
		t.Fatal(still, err)
	}
}
