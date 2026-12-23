package datastream

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/standardmetric"
	"thcpn-gin/internal/testdb"
)

func TestStandardMigrationAndMappings(t *testing.T) {
	ctx := t.Context()
	db := testdb.Open(t, 79)
	admin, device, stream, runtime := testdb.Admin(t, db), uuid.New(), uuid.New(), uuid.New()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO devices(id,name,device_type) VALUES ($1,'老站','standalone')`, device)
	exec(`INSERT INTO data_streams(id,device_id,code,name,type,unit,purpose,created_by,created_by_type) VALUES
    ($1,$3,'legacy-key','板后土壤水分20cm','telemetry','%','measurement',$4,'system_admin'),
    ($2,$3,'battery','电池','telemetry','V','status',$4,'system_admin')`, stream, runtime, device, admin)
	const snapshot = `SELECT jsonb_agg(to_jsonb(s) ORDER BY id)::text FROM data_streams s WHERE device_id=$1`
	read := func() string {
		t.Helper()
		var v string
		if err := db.QueryRow(ctx, snapshot, device).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	before := read()
	testdb.ApplyRange(t, db, 79, 80)
	testdb.Apply(t, db, "../../migrations/000080_standard_metrics.down.sql")
	testdb.ApplyAfter(t, db, 79)
	if before != read() {
		t.Fatal("migration modified legacy data streams")
	}
	s := NewService(db)
	standards, err := s.Standards(ctx)
	if err != nil || len(standards) != 19 {
		t.Fatal(err, len(standards))
	}
	entry := audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &admin, Action: "data_stream.observation", ResourceType: "data_stream", Result: audit.ResultSuccess}
	created, err := s.SaveStandard(ctx, Standard{Code: "custom", Name: "测试", Unit: "m", ShortKey: "custom", Enabled: true}, entry)
	if err != nil || created.Revision != 1 {
		t.Fatal(created, err)
	}
	created.Enabled = false
	if _, err := s.SaveStandard(ctx, created, entry); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveStandard(ctx, created, entry); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("stale revision", err)
	}
	fields, n, err := s.StreamFields(ctx, "老站", "-", &device, 1, 20)
	if err != nil || n != 1 || len(fields) != 1 || fields[0].ID != stream {
		t.Fatal(fields, n, err)
	}
	hint := fields[0].Suggestion
	if hint == nil || hint.Code != "soil_water" || hint.Position != "板后" || hint.Depth == nil || *hint.Depth != 20 {
		t.Fatal(hint)
	}
	var x FieldChange
	if err := json.Unmarshal([]byte(`{"code":"legacy-key","standard_code":"soil_water","depth_cm":20,"position":"板后","name":"板后土壤水分20cm","unit":"%"}`), &x); err != nil {
		t.Fatal(err)
	}
	x.ID = stream
	if x.Code != "legacy-key" || x.Details.Code != "soil_water" {
		t.Fatal(x)
	}
	bad := x
	bad.ID = runtime
	bad.Code = "battery"
	bad.Name = "电池"
	bad.Unit = "V"
	if err := s.SaveFields(ctx, []FieldChange{x, bad}, entry); err == nil {
		t.Fatal("runtime reassigned")
	}
	bad = x
	bad.Details.Code = "custom"
	if err := s.SaveFields(ctx, []FieldChange{bad}, entry); err == nil {
		t.Fatal("disabled standard assigned")
	}
	if err := s.SaveFields(ctx, []FieldChange{x}, entry); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveFields(ctx, []FieldChange{x}, entry); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal("stale write", err)
	}
	get := func() *standardmetric.Observation {
		t.Helper()
		item, err := s.Get(ctx, stream)
		if err != nil || item.Observation == nil {
			t.Fatal(item, err)
		}
		return item.Observation
	}
	if o := get(); o.Name != "土壤水分" || o.Unit != "%" || o.Origin != "manual" || o.Revision != 1 {
		t.Fatal(o)
	}
	inherit := func() {
		t.Helper()
		err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			return standardmetric.Inherit(ctx, tx, stream, standardmetric.Details{Code: "air_temp"})
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	inherit()
	if get().Code != "soil_water" {
		t.Fatal("manual association overwritten")
	}
	x.Revision = 1
	x.Details = standardmetric.Details{}
	if err := s.SaveFields(ctx, []FieldChange{x}, entry); err != nil {
		t.Fatal(err)
	}
	inherit()
	if get().Code != "" || get().Revision != 2 {
		t.Fatal("manual clear overwritten")
	}
	if _, total, err := s.StreamFields(ctx, "", "soil_water", nil, 1, 20); err != nil || total != 0 {
		t.Fatal(total, err)
	}
	nodes, err := s.ActiveNodeStreams(ctx, []uuid.UUID{device})
	if err != nil || len(nodes[device]) != 2 {
		t.Fatal("missing streams for linked devices", err, nodes)
	}
	for _, x := range nodes[device] {
		if x.ID == stream && (x.Observation == nil || x.Observation.Revision != 2) || x.ID == runtime && x.Observation != nil {
			t.Fatalf("wrong stream projection: %+v", x)
		}
	}
	if before != read() {
		t.Fatal("mapping modified legacy data streams")
	}
}

func TestSuggestionRefusesAmbiguousMeasurements(t *testing.T) {
	for _, x := range [][2]string{{"air_temp", "°C"}, {"气温", "m"}, {"最高气温", "℃"}, {"土温和气温", "℃"}, {"水分", "%"}, {"土壤水分", "V"}} {
		if s := suggest(x[0], x[1]); s != nil {
			t.Fatal(x, s)
		}
	}
}
