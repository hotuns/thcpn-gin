package deviceclassification

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"

	"thcpn-gin/internal/site"
	"thcpn-gin/internal/testdb"
)

func TestManualInstallationMapDoesNotRequireSourceAvailability(t *testing.T) {
	db := testdb.Open(t, 0)
	id := uuid.New()
	ctx := t.Context()
	if _, err := db.Exec(ctx, `INSERT INTO devices(id,name,device_type) VALUES($1,'Installation','standalone')`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO device_profiles(device_id,latitude,longitude) VALUES($1,40.1,116.2)`, id); err != nil {
		t.Fatal(err)
	}
	called := false
	svc := NewService(db, func(context.Context, []uuid.UUID) (map[uuid.UUID]SourceLocation, error) {
		called = true
		return nil, nil
	})
	result, err := svc.Map(ctx, nil, false)
	if err != nil || len(result.Items) != 1 {
		t.Fatalf("map: %#v %v", result, err)
	}
	if called {
		t.Fatal("source lookup should be skipped for an explicit installation position")
	}
	if result.Items[0].LocationSource != "device" || result.Items[0].Latitude == nil || *result.Items[0].Latitude != 40.1 {
		t.Fatalf("installation position missing: %#v", result.Items[0])
	}
}

func TestMapKeepsGatewayAndPhysicalNodeIdentitiesSeparate(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	source, gateway := uuid.New(), uuid.New()
	const gatewayAsset = "LR-82000001"
	const nodeAsset = "LR-82000002"
	const nodeSN = "FACTORY-NODE-031"
	must := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	var gt200ID, lr100ID uuid.UUID
	if err := db.QueryRow(ctx, `SELECT id FROM product_models WHERE code='gt200'`).Scan(&gt200ID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `SELECT id FROM product_models WHERE code='lr100'`).Scan(&lr100ID); err != nil {
		t.Fatal(err)
	}
	must(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by)
		VALUES($1,'LoRa source','http_api','lorawan_v2','env:UNUSED',$2)`, source, admin)
	must(`INSERT INTO devices(id,name,serial_no,asset_no,device_type,product_model_id)
		VALUES($1,'Gateway','LEGACY-GATEWAY-SERIAL',$2,'gateway',$3)`, gateway, gatewayAsset, gt200ID)
	must(`INSERT INTO device_source_refs(device_id,data_source_id,adapter_code,external_key)
		VALUES($1,$2,'lorawan_v2','UPSTREAM-GATEWAY-SN')`, gateway, source)
	must(`INSERT INTO node_profiles(device_id,node_index,name,latitude,longitude,updated_by,updated_by_type)
		VALUES($1,31,'Soil node',40.1,116.2,$2,'system_admin')`, gateway, admin)
	must(`INSERT INTO lorawan_physical_nodes(data_source_id,external_id,sn,gateway_device_id,node_index,asset_no,product_model_id)
		VALUES($1,31,$2,$3,31,$4,$5)`, source, nodeSN, gateway, nodeAsset, lr100ID)

	result, err := NewService(db).Map(ctx, nil, true)
	if err != nil || len(result.Items) != 2 {
		t.Fatalf("map: %#v %v", result, err)
	}
	parent, child := result.Items[0], result.Items[1]
	if parent.DeviceID != gateway || parent.AssetNo != gatewayAsset || parent.NodeSN != "" ||
		parent.Environment.Product == nil || parent.Environment.Product.Code != "gt200" || parent.BusinessType != "network" {
		t.Fatalf("gateway identity: %#v", parent)
	}
	if child.GatewayDeviceID == nil || *child.GatewayDeviceID != gateway || child.NodeIndex == nil || *child.NodeIndex != 31 ||
		child.AssetNo != nodeAsset || child.NodeSN != nodeSN || child.Name != "Soil node" ||
		child.Environment.Product == nil || child.Environment.Product.Code != "lr100" ||
		child.Environment.ProductSeries == nil || child.Environment.ProductSeries.Code != "tree_radial_growth" {
		t.Fatalf("physical node identity/product mismatch: %#v", child)
	}
	encoded, err := json.Marshal(result)
	if err != nil || strings.Contains(string(encoded), "serial_no") || strings.Contains(string(encoded), "LEGACY-GATEWAY-SERIAL") {
		t.Fatalf("map exposes legacy identity: %s %v", encoded, err)
	}
}

func TestProductCatalogAndSiteProfilesMigrationAndInheritance(t *testing.T) {
	db := testdb.Open(t, 61)
	ctx := t.Context()

	userID, wsID, projectID, siteID, devID := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	var forestID, grasslandID uuid.UUID
	if err := db.QueryRow(ctx, `SELECT id FROM device_taxonomy_terms WHERE kind='ecosystem' AND code='forest'`).Scan(&forestID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `SELECT id FROM device_taxonomy_terms WHERE kind='ecosystem' AND code='grassland'`).Scan(&grasslandID); err != nil {
		t.Fatal(err)
	}
	must := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	must(`INSERT INTO users(id,name,email) VALUES($1,'U',$2)`, userID, userID.String()+"@test.local")
	must(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','WS',$2)`, wsID, userID)
	must(`INSERT INTO projects(id,workspace_id,name,created_by) VALUES($1,$2,'P',$3)`, projectID, wsID, userID)
	must(`INSERT INTO sites(id,workspace_id,project_id,name,description,latitude,longitude,created_by) VALUES($1,$2,$3,'S','坡向北',40,116,$4)`, siteID, wsID, projectID, userID)
	must(`INSERT INTO site_environment_profiles(site_id,ecosystem_term_id,altitude_m,research_tags) VALUES($1,$2,1234.5,ARRAY['长期观测'])`, siteID, forestID)
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'Station','standalone')`, devID)
	must(`INSERT INTO device_assignments(device_id,workspace_id,project_id,site_id) VALUES($1,$2,$3,$4)`, devID, wsID, projectID, siteID)
	must(`INSERT INTO device_environment_profiles(device_id,ecosystem_term_id,research_tags,overridden_fields) VALUES($1,$2,ARRAY['old-tag'],ARRAY['ecosystem'])`, devID, grasslandID)

	testdb.Apply(t, db, "../../migrations/000062_simplify_device_classification.up.sql")
	// Pre-000065 legacy product term assigned directly to a device.
	legacyModelID := uuid.New()
	must(`INSERT INTO device_taxonomy_terms(id,kind,code,name_zh,name_en) VALUES($1,'product','zc200_weather','ZC200气象观测站','ZC200 Weather Station')`, legacyModelID)
	must(`UPDATE devices SET product_term_id=$1 WHERE id=$2`, legacyModelID, devID)
	testdb.Apply(t, db, "../../migrations/000063_product_series.up.sql")
	testdb.Apply(t, db, "../../migrations/000064_admin_atlas.up.sql")
	testdb.Apply(t, db, "../../migrations/000065_product_catalog_and_site_profiles.up.sql")
	testdb.Apply(t, db, "../../migrations/000072_image_types.up.sql")
	testdb.Apply(t, db, "../../migrations/000073_operation_defaults.up.sql")

	svc := NewService(db)
	catalog, err := svc.ProductCatalog(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Series) != 12 || len(catalog.Models) != 26 {
		t.Fatalf("unexpected seeded catalog counts: series=%d models=%d", len(catalog.Series), len(catalog.Models))
	}

	// Verify LM-FLUX (thcpn -> carbon) and ASMS403 spelling fix.
	var lmFluxFamily, lmFluxBiz, asmsName string
	if err := db.QueryRow(ctx, `SELECT pm.source_family, ps.business_type FROM product_models pm JOIN product_series ps ON ps.id=pm.series_id WHERE pm.code='lm_flux'`).Scan(&lmFluxFamily, &lmFluxBiz); err != nil || lmFluxFamily != "thcpn" || lmFluxBiz != "carbon" {
		t.Fatalf("lm_flux mapping: family=%q biz=%q err=%v", lmFluxFamily, lmFluxBiz, err)
	}
	if err := db.QueryRow(ctx, `SELECT name_zh FROM product_models WHERE code='asms403'`).Scan(&asmsName); err != nil || asmsName != "ASMS403空气-土壤温湿度记录仪" {
		t.Fatalf("asms403 name: %q err=%v", asmsName, err)
	}

	// Keep the device ecosystem and the other site's profile, independently of legacy products.
	env, err := svc.Get(ctx, devID)
	if err != nil {
		t.Fatal(err)
	}
	if env.Effective.Ecosystem == nil || env.Effective.Ecosystem.ID != grasslandID || env.Sources["ecosystem"] != "device" {
		t.Fatalf("expected migrated device ecosystem override, got %#v", env)
	}
	if env.Effective.AltitudeM == nil || *env.Effective.AltitudeM != 1234.5 {
		t.Fatalf("expected inherited site_profiles altitude, got %#v", env.Effective.AltitudeM)
	}
	if env.Direct.Product != nil || env.Direct.ProductSeries != nil {
		t.Fatalf("legacy product leaked into the new catalog: %#v", env.Direct)
	}
	var oldID uuid.UUID
	if err := db.QueryRow(ctx, "SELECT product_term_id FROM devices WHERE id=$1", devID).Scan(&oldID); err != nil || oldID != legacyModelID {
		t.Fatalf("unrelated legacy association changed: %v %v", oldID, err)
	}

	// Site service transparently reads and writes site_profiles.
	siteSvc := site.NewService(db)
	loadedSite, err := siteSvc.Get(ctx, siteID)
	if err != nil || loadedSite.EcosystemTermID == nil || *loadedSite.EcosystemTermID != forestID || loadedSite.AltitudeM == nil || *loadedSite.AltitudeM != 1234.5 {
		t.Fatalf("site service profile read: %#v %v", loadedSite, err)
	}

	// Offline map keeps site fallback and tags.
	offline := NewService(db, func(context.Context, []uuid.UUID) (map[uuid.UUID]SourceLocation, error) {
		return nil, errors.New("source unavailable")
	})
	mapped, err := offline.Map(ctx, &wsID, false)
	if err != nil || len(mapped.Items) != 1 {
		t.Fatalf("map: %+v, %v", mapped, err)
	}
	point := mapped.Items[0]
	if point.LocationSource != "site" || point.Latitude == nil || *point.Latitude != 40 || point.Longitude == nil || *point.Longitude != 116 ||
		point.Environment.Ecosystem == nil || point.Environment.Ecosystem.ID != grasslandID || len(point.Tags) != 1 || point.Tags[0] != "old-tag" {
		t.Fatalf("site fallback and workspace tags: %+v", point)
	}

	// Device taxonomy now rejects product terms.
	if _, err := svc.UpsertTerm(ctx, Term{Kind: "product", Code: "bad", NameZH: "错误", NameEN: "Bad"}); err == nil {
		t.Fatal("accepted non-ecosystem kind in device_taxonomy_terms")
	}

	// Product catalog CRUD and validation.
	series, err := svc.UpsertProductSeries(ctx, ProductSeries{Code: "custom_station", NameZH: "自定义观测站", NameEN: "Custom Station", BusinessType: "standalone", TargetKind: "device"})
	if err != nil {
		t.Fatal(err)
	}
	model, err := svc.UpsertProductModel(ctx, ProductModel{Code: "field_station", NameZH: "现场观测站", NameEN: "Field Station", SeriesID: series.ID, SourceFamily: "thcpn"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Update(ctx, UpdateInput{DeviceID: devID, ProductModelSet: true, ProductModelID: &model.ID, ActorID: userID}); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteProductSeries(ctx, series.ID); err == nil {
		t.Fatal("deleted series containing a model")
	}
	if err := svc.DeleteProductModel(ctx, model.ID); err == nil {
		t.Fatal("deleted in-use product model")
	}

	// Cannot assign a LoRaWAN node model to a main device.
	var lr100ID, mcs40ID, lmFluxID uuid.UUID
	if err := db.QueryRow(ctx, `SELECT id FROM product_models WHERE code='lr100'`).Scan(&lr100ID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `SELECT id FROM product_models WHERE code='mcs40'`).Scan(&mcs40ID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `SELECT id FROM product_models WHERE code='lm_flux'`).Scan(&lmFluxID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Update(ctx, UpdateInput{DeviceID: devID, ProductModelSet: true, ProductModelID: &lr100ID, ActorID: userID}); err == nil {
		t.Fatal("accepted node-only product model on device")
	}

	// Source family mismatch is rejected when device has an active source ref, while matching family (LM-FLUX on thcpn) succeeds.
	source := uuid.New()
	must(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'THCPN Source','mysql','thcpn','env:UNUSED',$2)`, source, testdb.Admin(t, db))
	must(`INSERT INTO device_source_refs(device_id,data_source_id,adapter_code,external_key) VALUES($1,$2,'thcpn_legacy_mysql','1001')`, devID, source)
	if _, err := svc.Update(ctx, UpdateInput{DeviceID: devID, ProductModelSet: true, ProductModelID: &mcs40ID, ActorID: userID}); err == nil {
		t.Fatal("accepted carbon source_family model on thcpn device")
	}
	env, err = svc.Update(ctx, UpdateInput{DeviceID: devID, ProductModelSet: true, ProductModelID: &lmFluxID, ActorID: userID, ActorType: "system_admin"})
	if err != nil || env.Effective.Product == nil || env.Effective.Product.Code != "lm_flux" || env.Effective.ProductSeries == nil || env.Effective.ProductSeries.BusinessType != "carbon" {
		t.Fatalf("assign lm_flux to thcpn device: %#v %v", env, err)
	}

	// Child inherits gateway ecosystem, not product.
	child := uuid.New()
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'Probe','gateway_node')`, child)
	must(`UPDATE devices SET device_type='gateway' WHERE id=$1`, devID)
	must(`INSERT INTO device_relations(parent_device_id,child_device_id,data_source_id,external_parent_device_id,external_child_device_id,relation_type) VALUES($1,$2,$3,1,2,'gateway_node')`, devID, child, source)
	childEnv, err := svc.Get(ctx, child)
	if err != nil || childEnv.Effective.Ecosystem == nil || childEnv.Effective.Ecosystem.ID != grasslandID || childEnv.Sources["ecosystem"] != "gateway" || childEnv.Effective.Product != nil {
		t.Fatalf("child classification: %+v, %v", childEnv, err)
	}

	// Clearing ecosystem override falls back to site_profiles ecosystem while keeping product.
	env, err = svc.Update(ctx, UpdateInput{DeviceID: devID, OverriddenFields: []string{}, OverriddenSet: true, ActorID: userID, ActorType: "system_admin"})
	if err != nil || env.Effective.Ecosystem == nil || env.Effective.Ecosystem.ID != forestID || env.Sources["ecosystem"] != "site" || env.Effective.Product == nil || env.Effective.Product.ID != lmFluxID {
		t.Fatalf("clear ecosystem override: %#v %v", env, err)
	}

	// Inactive series rejects new assignments.
	series.Status = "inactive"
	if _, err := svc.UpsertProductSeries(ctx, series); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Update(ctx, UpdateInput{DeviceID: child, ProductModelSet: true, ProductModelID: &model.ID, ActorID: userID}); err == nil {
		t.Fatal("assigned model in inactive series")
	}

	// Verify 000065 down -> up migration round-trip.
	testdb.Apply(t, db, "../../migrations/000073_operation_defaults.down.sql")
	testdb.Apply(t, db, "../../migrations/000072_image_types.down.sql")
	testdb.Apply(t, db, "../../migrations/000065_product_catalog_and_site_profiles.down.sql")
	testdb.Apply(t, db, "../../migrations/000065_product_catalog_and_site_profiles.up.sql")
	stored, err := svc.Get(ctx, devID)
	if err != nil || stored.Direct.Product == nil || stored.Direct.Product.ID != lmFluxID || stored.Effective.Ecosystem == nil || stored.Effective.Ecosystem.ID != forestID {
		t.Fatalf("000065 down/up round-trip lost data: %#v %v", stored, err)
	}
}

func TestProductPatchAcrossCatalogUpgrade(t *testing.T) {
	for _, tc := range []struct {
		body  string
		clear bool
		fail  bool
	}{
		{body: `{"product_term_id":null}`},
		{body: `{"product_term_id":"274f136f-47c7-48d1-9505-16234a3844b9"}`, fail: true},
		{body: `{"product_model_id":null}`, clear: true},
	} {
		var req updateRequest
		if err := json.Unmarshal([]byte(tc.body), &req); err != nil {
			t.Fatal(err)
		}
		input, err := parseUpdate(uuid.New(), uuid.New(), "system_admin", req)
		if (err != nil) != tc.fail || input.ProductModelSet != tc.clear || input.ProductModelID != nil {
			t.Errorf("%s: %+v, %v", tc.body, input, err)
		}
	}
}

func TestCatalogCutoverResetsOnlyReviewedAssociations(t *testing.T) {
	db := testdb.Open(t, 64)
	ctx := t.Context()
	const deviceID = "c91ea908-ab17-4f18-81ed-7f5b7ccc8e90"
	const oldModel = "274f136f-47c7-48d1-9505-16234a3844b9"
	const forest = "135fb926-9935-4946-bf7f-9865e326f018"
	reviewed := []struct{ id, revision string }{
		{"2fb66151-e9ee-4cba-ba66-0c29ab41cd00", "2026-08-31 06:36:37.075392+00"},
		{"6e8bd0f9-8774-44b2-b779-bfc225fc8299", "2026-08-30 08:51:58.622583+00"},
		{"ac8bfe8f-8ac0-4b0f-aa4f-c75b42e9cd52", "2026-08-27 08:14:10.387698+00"},
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	check := func(q string, args ...any) {
		t.Helper()
		var ok bool
		if err := db.QueryRow(ctx, q, args...).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s: %v, %v", q, ok, err)
		}
	}
	user, workspace, project := uuid.New(), uuid.New(), uuid.New()
	exec("INSERT INTO users(id,name,email) VALUES($1,'U','user@test.local')", user)
	exec("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','WS',$2)", workspace, user)
	exec("INSERT INTO projects(id,workspace_id,name,created_by) VALUES($1,$2,'P',$3)", project, workspace, user)
	exec("UPDATE device_taxonomy_terms SET id=$1 WHERE kind='ecosystem' AND code='forest'", forest)
	exec("INSERT INTO device_taxonomy_terms(id,kind,code,name_zh,name_en) VALUES ($1,'product','zc300','旧 ZC300','Old ZC300')", oldModel)
	exec(`INSERT INTO devices(id,asset_no,name,product_term_id,ecosystem_term_id,updated_at)
		VALUES($1,'ZC-00015380','Station',$2,$3,'2026-11-29 08:19:01.622540+00')`, deviceID, oldModel, forest)
	for _, s := range reviewed {
		exec(`INSERT INTO sites(id,workspace_id,project_id,name,created_by,latitude,longitude,ecosystem_term_id,updated_at)
			VALUES($1,$2,$3,$4,$5,40,116,$6,$7::text::timestamptz)`, s.id, workspace, project, s.id, user, forest, s.revision)
	}
	other := uuid.New()
	exec("INSERT INTO sites(id,workspace_id,project_id,name,created_by) VALUES($1,$2,$3,'Unclassified',$4)", other, workspace, project, user)
	exec("INSERT INTO device_assignments(device_id,workspace_id,project_id,site_id) VALUES($1,$2,$3,$4)", deviceID, workspace, project, reviewed[0].id)
	source, node := uuid.New(), uuid.New()
	exec("INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'LoRa','http_api','lorawan_v2','env:UNUSED',$2)", source, testdb.Admin(t, db))
	exec("INSERT INTO lorawan_physical_nodes(id,data_source_id,external_id,sn) VALUES($1,$2,3,'TEST-3')", node, source)

	const up = "../../migrations/000065_product_catalog_and_site_profiles.up.sql"
	const down = "../../migrations/000065_product_catalog_and_site_profiles.down.sql"
	t.Run("edits after the review are kept", func(t *testing.T) {
		migration, err := os.ReadFile(up)
		if err != nil {
			t.Fatal(err)
		}
		tx, err := db.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		if _, err := tx.Exec(ctx, "UPDATE sites SET updated_at=updated_at + interval '1 second' WHERE id=$1", reviewed[0].id); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, "UPDATE devices SET updated_at=updated_at + interval '1 second' WHERE id=$1", deviceID); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
		var siteKept, oldModelKept bool
		if err := tx.QueryRow(ctx, `SELECT
			(SELECT ecosystem_term_id=$2 FROM site_profiles WHERE site_id=$1),
			(SELECT product_term_id=$4 FROM devices WHERE id=$3)`, reviewed[0].id, forest, deviceID, oldModel).Scan(&siteKept, &oldModelKept); err != nil || !siteKept || !oldModelKept {
			t.Fatalf("changed site/device: %v %v %v", siteKept, oldModelKept, err)
		}
	})
	testdb.Apply(t, db, up)
	check("SELECT product_term_id IS NULL AND product_model_id IS NULL AND ecosystem_term_id=$2 FROM devices WHERE id=$1 AND asset_no='ZC-00015380'", deviceID, forest)
	check("SELECT COUNT(*)=4 AND COUNT(ecosystem_term_id)=0 AND COUNT(latitude)=3 AND COUNT(longitude)=3 FROM sites WHERE project_id=$1", project)
	check("SELECT COUNT(*)=0 FROM site_profiles")
	check("SELECT site_id=$2 AND status='active' FROM device_assignments WHERE device_id=$1", deviceID, reviewed[0].id)
	check("SELECT id <> $1 FROM product_models WHERE code='zc300'", oldModel)

	// Re-enter even the same ecosystem on a reviewed site; the v64 reader sees it immediately.
	siteSvc := site.NewService(db)
	forestID := uuid.MustParse(forest)
	zero := 0.0
	if _, err := siteSvc.Update(ctx, site.UpdateInput{SiteID: uuid.MustParse(reviewed[0].id), EcosystemTermID: &forestID, AltitudeM: &zero, ActorID: &user}); err != nil {
		t.Fatal(err)
	}
	check("SELECT ecosystem_term_id=$2 AND altitude_m=0 FROM sites WHERE id=$1", reviewed[0].id, forest)
	check("SELECT updated_by=$2 FROM site_profiles WHERE site_id=$1", reviewed[0].id, user)
	// v64 updates, including explicit clears, are visible to the new profile reader.
	exec("UPDATE sites SET ecosystem_term_id=$2, altitude_m=1 WHERE id=$1", reviewed[1].id, forest)
	check("SELECT ecosystem_term_id=$2 AND altitude_m=1 FROM site_profiles WHERE site_id=$1", reviewed[1].id, forest)
	exec("UPDATE sites SET altitude_m=NULL, ecosystem_term_id=NULL WHERE id=$1", reviewed[1].id)
	check("SELECT ecosystem_term_id IS NULL AND altitude_m IS NULL FROM site_profiles WHERE site_id=$1", reviewed[1].id)
	exec("UPDATE devices SET product_model_id=(SELECT id FROM product_models WHERE code='zc300') WHERE id=$1", deviceID)
	exec("UPDATE lorawan_physical_nodes SET product_model_id=(SELECT id FROM product_models WHERE code='lr100') WHERE id=$1", node)
	exec("DELETE FROM product_models WHERE code='zc900'")
	testdb.Apply(t, db, down)
	check("SELECT to_regclass('public.product_models') IS NULL AND to_regclass('public.site_profiles') IS NULL")
	check("SELECT product_term_id IS NULL FROM devices WHERE id=$1", deviceID)
	exec("UPDATE sites SET ecosystem_term_id=$2, altitude_m=15 WHERE id=$1", other, forest)
	testdb.Apply(t, db, up)
	check("SELECT COUNT(*)=0 FROM product_models WHERE code='zc900'")
	check("SELECT to_regnamespace('ieswatch_0065_rollback') IS NULL")
	check("SELECT ecosystem_term_id=$2 AND altitude_m=0 AND updated_by=$3 FROM site_profiles WHERE site_id=$1", reviewed[0].id, forest, user)
	check("SELECT ecosystem_term_id=$2 AND altitude_m=15 FROM site_profiles WHERE site_id=$1", other, forest)
	check("SELECT product_model_id=(SELECT id FROM product_models WHERE code='zc300') FROM devices WHERE id=$1", deviceID)
	check("SELECT product_model_id=(SELECT id FROM product_models WHERE code='lr100') FROM lorawan_physical_nodes WHERE id=$1 AND sn='TEST-3'", node)
}

func TestGeneratedCatalogCodes(t *testing.T) {
	s := NewService(testdb.Open(t, 0))
	ctx := t.Context()

	eco, err := s.UpsertTerm(ctx, Term{Kind: "ecosystem", NameZH: "测试生态", NameEN: "Test Ecosystem"})
	if err != nil || eco.Code == "" {
		t.Fatalf("create ecosystem: %#v %v", eco, err)
	}
	eco.NameZH = "测试生态改名"
	ecoSaved, err := s.UpsertTerm(ctx, eco)
	if err != nil || ecoSaved.Code != eco.Code {
		t.Fatalf("ecosystem code changed: %q -> %q %v", eco.Code, ecoSaved.Code, err)
	}

	series, err := s.UpsertProductSeries(ctx, ProductSeries{NameZH: "测试系列", NameEN: "Test Series", BusinessType: "standalone", TargetKind: "device"})
	if err != nil || series.Code == "" {
		t.Fatalf("create series: %#v %v", series, err)
	}
	series.NameZH = "测试系列改名"
	seriesSaved, err := s.UpsertProductSeries(ctx, series)
	if err != nil || seriesSaved.Code != series.Code {
		t.Fatalf("series code changed: %q -> %q %v", series.Code, seriesSaved.Code, err)
	}

	model, err := s.UpsertProductModel(ctx, ProductModel{SeriesID: series.ID, NameZH: "测试型号", NameEN: "Test Model", SourceFamily: "thcpn"})
	if err != nil || model.Code == "" {
		t.Fatalf("create model: %#v %v", model, err)
	}
	model.NameZH = "测试型号改名"
	modelSaved, err := s.UpsertProductModel(ctx, model)
	if err != nil || modelSaved.Code != model.Code {
		t.Fatalf("model code changed: %q -> %q %v", model.Code, modelSaved.Code, err)
	}
}
