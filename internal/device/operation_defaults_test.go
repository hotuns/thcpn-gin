package device

import (
	"testing"

	"github.com/google/uuid"
	"thcpn-gin/internal/deviceclassification"
	"thcpn-gin/internal/testdb"
)

func TestModelOperationsAndDeviceExceptions(t *testing.T) {
	db := testdb.Open(t, 72)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	old, id := uuid.New(), uuid.New()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO devices(id,name) VALUES($1,'old'),($2,'new')", old, id)
	exec("INSERT INTO device_capabilities(device_id,capability_code) VALUES($1,'calibratable'),($2,'firmware_update')", old, id)
	testdb.ApplyAfter(t, db, 72)
	svc := NewService(db)
	catalog := deviceclassification.NewService(db)
	list, err := catalog.ProductCatalog(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	var model deviceclassification.ProductModel
	for _, m := range list.Models {
		if m.Code == "zc500" {
			model = m
			break
		}
	}
	if model.ID == uuid.Nil {
		t.Fatal("missing model")
	}
	save := func(firmware, calibration bool) {
		t.Helper()
		model.OperationDefaults = map[string]bool{"firmware_update": firmware, "calibratable": calibration}
		if _, err := catalog.UpsertProductModel(ctx, model); err != nil {
			t.Fatal(err)
		}
	}
	check := func(device uuid.UUID, firmware, calibration bool) Device {
		t.Helper()
		d, err := svc.GetAsset(ctx, device)
		if err != nil || hasCapability(d.Operations, "firmware_update") != firmware || hasCapability(d.Operations, "calibratable") != calibration {
			t.Fatalf("operations %v, wanted firmware %v calibration %v: %v", d.Operations, firmware, calibration, err)
		}
		return d
	}
	check(old, false, true)
	check(id, true, false)
	save(false, true)
	if _, err := svc.AdminUpdate(ctx, AdminUpdateInput{DeviceID: id, ProductModelID: &model.ID}); err != nil {
		t.Fatal(err)
	}
	check(id, false, true)
	save(true, false)
	check(id, true, false)
	override := func(settings map[string]bool) error {
		_, err := svc.UpdateCapabilities(ctx, UpdateCapabilitiesInput{ActorUserID: admin, DeviceID: id, OperationOverrides: settings})
		return err
	}
	if err := override(map[string]bool{"firmware_update": false, "calibratable": true}); err != nil {
		t.Fatal(err)
	}
	exec("INSERT INTO device_capabilities(device_id,capability_code) VALUES($1,'firmware_update') ON CONFLICT DO NOTHING", id)
	if err := override(map[string]bool{"image_capture": true}); err == nil {
		t.Fatal("accepted a derived operation")
	}
	d := check(id, false, true)
	if len(d.OperationOverrides) != 2 {
		t.Fatal("missing override flags")
	}
	if err := override(map[string]bool{}); err != nil {
		t.Fatal(err)
	}
	check(id, true, false)
	if _, err := svc.UpdateCapabilities(ctx, UpdateCapabilitiesInput{ActorUserID: admin, DeviceID: id, AppendOnly: true, Capabilities: []string{"calibratable"}}); err != nil {
		t.Fatal(err)
	}
	check(id, true, true)
	save(false, false)
	check(id, false, true)
	exec("UPDATE device_capability_definitions SET status='disabled' WHERE code='calibratable'")
	check(id, false, false)
	exec("UPDATE device_capability_definitions SET status='active' WHERE code='calibratable'")
	testdb.Apply(t, db, "../../migrations/000075_channel_classification.down.sql")
	testdb.Apply(t, db, "../../migrations/000074_processing_scan_progress.down.sql")
	testdb.Apply(t, db, "../../migrations/000073_operation_defaults.down.sql")
	testdb.ApplyRange(t, db, 72, 75)
	check(id, false, true)
	check(old, false, true)
}
