package thcpn

import (
	"database/sql"
	"strings"
	"testing"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/testdb"

	"github.com/google/uuid"
)

type thcpnConfigFixture struct {
	svc    *Service
	mysql  *sql.DB
	device uuid.UUID
	actor  uuid.UUID
}

func newTHCPNConfigTestDevice(t *testing.T) thcpnConfigFixture {
	t.Helper()
	mysql, dsn := testdb.MySQL(t, "thcpn_config_"+strings.ReplaceAll(uuid.NewString(), "-", ""))
	ctx := t.Context()
	if _, err := mysql.ExecContext(ctx, `CREATE TABLE device_config(id BIGINT PRIMARY KEY AUTO_INCREMENT,device_id BIGINT NOT NULL,data JSON,image JSON,control JSON,version VARCHAR(20),uuid VARCHAR(64),is_mg INT,created_at DATETIME,updated_at DATETIME,deleted_at DATETIME)`); err != nil {
		t.Fatal(err)
	}
	if _, err := mysql.ExecContext(ctx, `INSERT INTO device_config(id,device_id,data,image,control) VALUES(7,42,'[]','[]','{"a":1,"b":2}')`); err != nil {
		t.Fatal(err)
	}
	pg := testdb.Open(t, 0)
	actor, source, device := testdb.Admin(t, pg), uuid.New(), uuid.New()
	t.Setenv("TEST_THCPN_CONFIG_DSN", dsn)
	if _, err := pg.Exec(ctx, `INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'THCPN config','mysql','thcpn','env:TEST_THCPN_CONFIG_DSN',$2)`, source, actor); err != nil {
		t.Fatal(err)
	}
	if _, err := pg.Exec(ctx, `INSERT INTO devices(id,name,device_type) VALUES($1,'THCPN config','standalone')`, device); err != nil {
		t.Fatal(err)
	}
	if _, err := pg.Exec(ctx, `INSERT INTO device_source_refs(device_id,data_source_id,adapter_code,external_key) VALUES($1,$2,'thcpn_legacy_mysql','42')`, device, source); err != nil {
		t.Fatal(err)
	}
	return thcpnConfigFixture{svc: newTestService(pg), mysql: mysql, device: device, actor: actor}
}

func TestUpdateDeviceConfigOnlyCreatesChangedTHCPNVersion(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	input := platform.UpdateDeviceConfigInput{DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: 7, DataJSON: []byte("[]"), ImageJSON: []byte("[]"), ControlJSON: []byte(`{ "b": 2, "a": 1 }`)}
	unchanged, err := f.svc.UpdateDeviceConfig(ctx, input)
	if err != nil || unchanged.Config.ID != 7 || unchanged.WriteState == nil || unchanged.WriteState.Source != "unchanged" || unchanged.WriteState.Device != "not_sent" {
		t.Fatalf("equivalent settings created a revision: %+v %v", unchanged, err)
	}
	input.ControlJSON = []byte(`{"a":1,"b":3}`)
	updated, err := f.svc.UpdateDeviceConfig(ctx, input)
	if err != nil || updated.Config.ID <= 7 || updated.WriteState == nil || updated.WriteState.Source != "accepted" || updated.WriteState.Platform != "synced" {
		t.Fatalf("changed settings did not apply: %+v %v", updated, err)
	}
	if _, err := f.svc.UpdateDeviceConfig(ctx, input); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatalf("stale write did not retain its version check: %v", err)
	}
	var count int
	if err := f.mysql.QueryRowContext(ctx, `SELECT COUNT(*) FROM device_config WHERE device_id=42`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("expected only the initial version and one actual change, got %d: %v", count, err)
	}
}

func (f thcpnConfigFixture) saveSourceConfig(t *testing.T, data string) int64 {
	t.Helper()
	row, err := f.mysql.ExecContext(t.Context(), `INSERT INTO device_config(device_id,data,image,control) VALUES(42,?,'[]','{}')`, data)
	if err != nil {
		t.Fatal(err)
	}
	id, err := row.LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func (f thcpnConfigFixture) reconcile(t *testing.T, configID int64) platform.UpdateDeviceConfigResult {
	t.Helper()
	result, err := f.svc.ReconcileConfig(t.Context(), f.device, f.actor)
	if err != nil {
		t.Fatalf("sync source config %d: %v", configID, err)
	}
	if result.ConfigSnapshot.ExternalConfigID != configID {
		t.Fatalf("snapshot = %d, want %d", result.ConfigSnapshot.ExternalConfigID, configID)
	}
	return result
}

func TestReconcileTHCPNConfigRestoresRemovedMetric(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	first := f.reconcile(t, f.saveSourceConfig(t, `{"diams":{"desc":"径向生长","unit":"mm"}}`))
	if len(first.DataStreams) != 1 || len(first.Bindings) != 1 {
		t.Fatal("expected one metric and one binding")
	}
	streamID, bindingID := first.DataStreams[0].ID, first.Bindings[0].ID
	removed := f.reconcile(t, f.saveSourceConfig(t, "[]"))
	if len(removed.DisabledDataStreams) != 1 || removed.DisabledDataStreams[0].ID != streamID ||
		len(removed.DisabledBindings) != 1 || removed.DisabledBindings[0].ID != bindingID {
		t.Fatal("removing the metric should disable its original stream and binding")
	}

	restoredID := f.saveSourceConfig(t, `{"diams":{"desc":"树木径向生长","unit":"mm"}}`)
	op, err := f.svc.BeginSourceOperation(ctx, first.DataSourceID, &f.device, "config_update", "partial", nil, f.actor)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		restored := f.reconcile(t, restoredID)
		if len(restored.DataStreams) != 1 || restored.DataStreams[0].ID != streamID ||
			restored.DataStreams[0].Name != "树木径向生长" || restored.DataStreams[0].Status != "active" {
			t.Fatalf("expected the original active stream with its current name: %+v", restored.DataStreams)
		}
		bindings, err := f.svc.Queries.ListDataStreamBindingsByDataStream(ctx, streamID)
		if err != nil || len(bindings) != 1 || bindings[0].ID != bindingID || bindings[0].Status != "active" {
			t.Fatalf("original binding was not restored in place: %+v, %v", bindings, err)
		}
	}
	var reconciled bool
	if err := f.svc.DB.QueryRow(ctx, `SELECT status='reconciled' AND result->>'platform'='synced' FROM source_operations WHERE id=$1`, op).Scan(&reconciled); err != nil || !reconciled {
		t.Fatalf("partial operation was not reconciled: %v", err)
	}
	detail, err := f.svc.GetDeviceConfig(ctx, f.device)
	if err != nil {
		t.Fatal(err)
	}
	if detail.LatestConfig.ID != restoredID || detail.LatestSnapshot == nil || detail.LatestSnapshot.ExternalConfigID != restoredID {
		t.Fatalf("device detail should show source and snapshot at config %d", restoredID)
	}
}

func TestUpdateTHCPNConfigSelectsBindingForCurrentPayload(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	version := int64(7)
	var original uuid.UUID
	for _, step := range []struct{ data, payload string }{
		{`{"channel":{"type":"temperature"}}`, "columns"},
		{`{"channel":{"type":"image"}}`, "media"},
		{`{"channel":{"type":"temperature"}}`, "columns"},
	} {
		result, err := f.svc.UpdateDeviceConfig(ctx, platform.UpdateDeviceConfigInput{
			DeviceID: f.device, ActorUserID: f.actor, ExpectedConfigID: version,
			DataJSON: []byte(step.data), CapturePatch: true,
		})
		if err != nil || result.WriteState == nil || result.WriteState.Platform != "synced" {
			t.Fatalf("save %s configuration: %+v, %v", step.payload, result.WriteState, err)
		}
		version = result.Config.ID
		if len(result.DataStreams) != 1 || len(result.Bindings) != 1 {
			t.Fatal("expected a single source metric")
		}
		streamID := result.DataStreams[0].ID
		active, err := f.svc.Queries.GetActiveDataStreamBinding(ctx, streamID)
		if err != nil || active.PayloadType != step.payload || active.ID != result.Bindings[0].ID {
			t.Fatalf("history reader selected the wrong binding: %+v, %v", active, err)
		}
		var activeCount int
		if err := f.svc.DB.QueryRow(ctx, `SELECT count(*) FROM data_stream_bindings WHERE data_stream_id=$1 AND status='active'`, streamID).Scan(&activeCount); err != nil || activeCount != 1 {
			t.Fatalf("got %d active bindings for one source key: %v", activeCount, err)
		}
		if original == uuid.Nil {
			original = active.ID
		} else if step.payload == "columns" && active.ID != original {
			t.Fatal("switching back to telemetry lost the original binding")
		}
	}
}

func TestTHCPNSyncPreservesArchivedAndCustomBindings(t *testing.T) {
	f := newTHCPNConfigTestDevice(t)
	ctx := t.Context()
	version := f.saveSourceConfig(t, `{"diams":{"desc":"径向生长"}}`)
	first := f.reconcile(t, version)
	if len(first.Bindings) != 1 {
		t.Fatal("expected a single native binding")
	}
	binding := first.Bindings[0]
	if _, err := f.svc.DB.Exec(ctx, `UPDATE data_stream_bindings SET status='archived' WHERE id=$1`, binding.ID); err != nil {
		t.Fatal(err)
	}
	customID := uuid.New()
	if _, err := f.svc.DB.Exec(ctx, `INSERT INTO data_stream_bindings(id,data_stream_id,data_source_id,adapter_code,payload_type,table_name,created_by)
		VALUES($1,$2,$3,'thcpn_legacy_mysql','columns','custom_readings',$4)`, customID, binding.DataStreamID, binding.DataSourceID, f.actor); err != nil {
		t.Fatal(err)
	}
	resynced := f.reconcile(t, version)
	if len(resynced.Bindings) != 1 || resynced.Bindings[0].ID != binding.ID || resynced.Bindings[0].Status != "archived" {
		t.Fatal("sync should preserve the explicitly archived native binding")
	}
	active, err := f.svc.Queries.GetActiveDataStreamBinding(ctx, binding.DataStreamID)
	if err != nil || active.ID != customID || active.TableName == nil || *active.TableName != "custom_readings" {
		t.Fatalf("custom mapping was modified: %+v, %v", active, err)
	}
}
