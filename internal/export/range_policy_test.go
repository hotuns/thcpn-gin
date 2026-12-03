package export

import (
	"encoding/json"
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/billing"
	"thcpn-gin/internal/testdb"
	"time"

	"thcpn-gin/internal/systemsettings"
)

func TestUserExportRangeUsesSelectedContent(t *testing.T) {
	start := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, test := range []struct {
		name, kind string
		images     bool
		span       time.Duration
		reject     bool
	}{
		{"image boundary", "media_zip", false, 30 * 24 * time.Hour, false},
		{"image exceeds limit", "media_zip", false, 31*24*time.Hour + time.Second, true},
		{"mixed package", "standard_station_zip", true, 32 * 24 * time.Hour, true},
		{"group package without images", "group_site_zip", false, 365 * 24 * time.Hour, false},
		{"carbon exceeds year", "carbon_station_zip", false, 365*24*time.Hour + time.Second, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			cfg, err := json.Marshal(batchExportConfig{StartTime: start, EndTime: start.Add(test.span), IncludeData: true, IncludeImages: test.images})
			if err != nil {
				t.Fatal(err)
			}
			if err = (&Service{}).validateUserExportRange(t.Context(), ResolvedResource{ExportType: test.kind}, cfg); (err != nil) != test.reject {
				t.Fatalf("unexpected range result: %v", err)
			}
		})
	}
	ctx := systemsettings.With(t.Context(), systemsettings.Values{"export_image_days": 10})
	cfg, err := json.Marshal(batchExportConfig{StartTime: start, EndTime: start.Add(11 * 24 * time.Hour), IncludeImages: true})
	if err != nil {
		t.Fatal(err)
	}
	if err = (&Service{}).validateUserExportRange(ctx, ResolvedResource{ExportType: "standard_station_zip"}, cfg); err == nil {
		t.Fatal("configured image limit not applied")
	}
}

func TestSingleStationUsesBaseExportRights(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	owner, id := uuid.New(), uuid.New()
	if _, err := db.Exec(ctx, "INSERT INTO users(id,name,email) VALUES($1,'Owner','export@example.test')", owner); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, "INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)", id, owner); err != nil {
		t.Fatal(err)
	}
	s := Service{billing: billing.NewService(db, billing.Policy{BaseExportDays: 7})}
	for _, c := range []struct {
		devices []string
		images  bool
		days    int
		allow   bool
	}{
		{[]string{"1"}, false, 1, true}, {[]string{"1", "2"}, false, 1, false}, {[]string{"1"}, true, 1, false}, {[]string{"1"}, false, 8, false},
	} {
		raw, _ := json.Marshal(batchExportConfig{StartTime: time.Now().AddDate(0, 0, -c.days), EndTime: time.Now(), DeviceIDs: c.devices, IncludeData: true, IncludeImages: c.images})
		err := s.validateUserExportRange(ctx, ResolvedResource{WorkspaceID: id, ResourceType: "device_batch", ExportType: "standard_station_zip"}, raw)
		if (err == nil) != c.allow {
			t.Fatalf("%+v err %v", c, err)
		}
	}
}
