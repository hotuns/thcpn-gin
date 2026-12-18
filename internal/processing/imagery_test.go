package processing

import (
	"encoding/json"
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/datastream"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/deviceclassification"
	"thcpn-gin/internal/testdb"
)

func TestImageSourceMigrationAndSelection(t *testing.T) {
	db := testdb.Open(t, 71)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	user, ws, a, b, x, y, z := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	run("INSERT INTO users(id,name,email) VALUES($1,'User','user@example.test')", user)
	run("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Org',$2)", ws, user)
	run("INSERT INTO devices(id,name,device_type) VALUES($1,'A','standalone'),($2,'B','standalone')", a, b)
	run("INSERT INTO device_assignments(device_id,workspace_id) VALUES($1,$3),($2,$3)", a, b, ws)
	run("INSERT INTO device_capabilities(device_id,capability_code) VALUES($1,'ndvi_processing')", a)
	add := func(id, owner uuid.UUID, code string) {
		run("INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,$3,$3,'image',$4,'system_admin')", id, owner, code, admin)
	}
	add(x, a, "one")
	add(y, a, "two")
	extra := uuid.New()
	add(extra, a, "unconfirmed")
	testdb.ApplyAfter(t, db, 71)
	add(z, b, "one")
	run("INSERT INTO device_capabilities(device_id,capability_code) VALUES($1,'ndvi_processing')", b)
	svc := NewService(db, nil, nil)
	ds := datastream.NewService(db)
	ndvi := json.RawMessage(`{"required_capability":"ndvi_processing","inputs":[{"code":"red"},{"code":"nir"}]}`)
	rgb := json.RawMessage(`{"required_capability":"image_capture","inputs":[{"code":"image"}]}`)
	for code, raw := range map[string]json.RawMessage{"ndvi": ndvi, "gcc": rgb} {
		run("INSERT INTO processing_processors(code,version,name,manifest_json) VALUES($1,'1',$1,$2)", code, raw)
		if err := svc.ensureDefaultPlan(ctx, ProcessorManifest{Code: code, Version: "1", Name: code, Raw: raw}); err != nil {
			t.Fatal(err)
		}
	}
	check := func(id uuid.UUID, typ, src string, legacy bool) {
		t.Helper()
		row, err := ds.Get(ctx, id)
		if err != nil || row.ImageType != typ || row.ImageTypeSource != src || row.LegacyNDVI != legacy {
			t.Fatalf("camera %+v: %v", row, err)
		}
	}
	check(x, "unknown", "unknown", true)
	check(extra, "unknown", "unknown", true)
	check(z, "unknown", "unknown", false)
	checkPlans := func(id uuid.UUID, want string) {
		t.Helper()
		d, err := device.NewService(db).GetAsset(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		got := ""
		for _, m := range d.ProcessingOptions {
			if m.Complete {
				got += m.Code
			}
		}
		if got != want {
			t.Fatalf("got %q want %q", got, want)
		}
	}
	checkPlans(a, "ndvi")
	checkPlans(b, "")
	input := CreateInput{WorkspaceID: ws, TargetType: "device", TargetID: a, ProcessorCode: "ndvi", Inputs: []TaskInput{{SlotCode: "red", SourceType: "data_stream", SourceID: &x}, {SlotCode: "nir", SourceType: "data_stream", SourceID: &y}}}
	expect := func(ok bool) {
		t.Helper()
		if err := svc.validateInputCapabilities(ctx, input, ndvi, false); (err == nil) != ok {
			t.Fatalf("unexpected NDVI eligibility: %v", err)
		}
	}
	expect(true)
	input.Inputs[1].SourceID = &x
	expect(false)
	input.Inputs[1].SourceID = &y
	input.WorkspaceID = uuid.New()
	expect(false)
	input.WorkspaceID = ws
	input.Inputs[1].SourceID = &z
	expect(false)
	input.Inputs[1].SourceID = &y
	single := CreateInput{WorkspaceID: ws, TargetType: "device", TargetID: b, ProcessorCode: "gcc", Inputs: []TaskInput{{SlotCode: "image", SourceType: "data_stream", SourceID: &z}}}
	if svc.validateInputCapabilities(ctx, single, rgb, false) == nil || svc.validateInputCapabilities(ctx, single, rgb, true) != nil {
		t.Fatal("legacy RGB admission")
	}
	catalogSvc := deviceclassification.NewService(db)
	catalog, err := catalogSvc.ProductCatalog(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	var model deviceclassification.ProductModel
	for _, m := range catalog.Models {
		if m.SourceFamily == "thcpn" {
			model = m
			break
		}
	}
	testdb.Apply(t, db, "../../migrations/000075_channel_classification.down.sql")
	run("INSERT INTO product_image_defaults(model_id,stream_code,image_type) VALUES($1,'one','red'),($1,'two','nir')", model.ID)
	run("UPDATE devices SET product_model_id=$1 WHERE id=$2", model.ID, a)
	testdb.ApplyRange(t, db, 74, 75)
	run("UPDATE devices SET product_model_id=$1 WHERE id=$2", model.ID, b)
	check(z, "unknown", "unknown", false)
	run("UPDATE devices SET product_model_id=NULL WHERE id=$1", a)
	check(x, "red", "stream", false)
	check(y, "nir", "stream", false)
	check(extra, "unknown", "unknown", false)
	input.Inputs[0].SourceID = &extra
	expect(false)
	input.Inputs[0].SourceID = &x
	expect(true)
	input.Inputs[0].SourceID = &y
	input.Inputs[1].SourceID = &x
	expect(false)
	run("UPDATE data_streams SET status='disabled' WHERE id=$1", extra)
	change := datastream.ImageTypeUpdate{StreamID: x, Code: "one", Type: "rgb", PreviousType: "red", PreviousSource: "stream"}
	if ds.SetImageTypes(ctx, b, []datastream.ImageTypeUpdate{change}) == nil {
		t.Fatal("wrong device")
	}
	bad := change
	bad.StreamID = y
	bad.Code = "two"
	bad.PreviousType = "rgb"
	if ds.SetImageTypes(ctx, a, []datastream.ImageTypeUpdate{change, bad}) == nil {
		t.Fatal("accepted stale batch")
	}
	check(x, "red", "stream", false)
	if err = ds.SetImageTypes(ctx, a, []datastream.ImageTypeUpdate{change}); err != nil {
		t.Fatal(err)
	}
	if ds.SetImageTypes(ctx, a, []datastream.ImageTypeUpdate{change}) == nil {
		t.Fatal("stale write")
	}
	check(x, "rgb", "stream", false)
	checkPlans(a, "gcc")
	change.Type = "red"
	change.PreviousType = "rgb"
	change.PreviousSource = "stream"
	if err = ds.SetImageTypes(ctx, a, []datastream.ImageTypeUpdate{change}); err != nil {
		t.Fatal(err)
	}
	check(x, "red", "stream", false)
	checkPlans(a, "ndvi")
	pair := y.String()
	if err := ds.SetImageTypes(ctx, a, []datastream.ImageTypeUpdate{
		{StreamID: y, Code: "two", Type: "nir", PreviousType: "nir", PreviousSource: "stream"},
		{StreamID: x, Code: "one", Type: "red", PreviousType: "red", PreviousSource: "stream", Pair: &pair},
	}); err != nil {
		t.Fatal(err)
	}
	paired, err := ds.Get(ctx, x)
	if err != nil || paired.PairedNIR == nil || *paired.PairedNIR != y {
		t.Fatal("missing pair", err)
	}
	run("UPDATE data_streams SET name='changed' WHERE id=$1", y)
	paired, err = ds.Get(ctx, x)
	if err != nil || paired.PairedNIR != nil || !paired.ReviewRequired {
		t.Fatal("stale pair", err)
	}
	run("UPDATE data_streams SET status='disabled' WHERE id=$1", x)
	checkPlans(a, "")
	testdb.Apply(t, db, "../../migrations/000075_channel_classification.down.sql")
	testdb.Apply(t, db, "../../migrations/000074_processing_scan_progress.down.sql")
	testdb.Apply(t, db, "../../migrations/000073_operation_defaults.down.sql")
	testdb.Apply(t, db, "../../migrations/000072_image_types.down.sql")
	testdb.ApplyRange(t, db, 71, 75)
	check(y, "unknown", "unknown", true)
}
