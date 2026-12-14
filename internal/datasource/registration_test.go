package datasource

import (
	"context"
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/testdb"
)

func TestRegisterAndRetryKeepOriginalDeviceInformation(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	svc := NewService(db)
	for _, tc := range []struct{ kind, model string }{
		{"thcpn_standard", "zc500"}, {"thcpn_node", "zc500"}, {"thcpn_gateway", "gt100"}, {"carbon", "cs50"},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			var model, invalid uuid.UUID
			if err := db.QueryRow(ctx, "SELECT id FROM product_models WHERE code=$1", tc.model).Scan(&model); err != nil {
				t.Fatal(err)
			}
			if err := db.QueryRow(ctx, "SELECT id FROM product_models WHERE code='gt200'").Scan(&invalid); err != nil {
				t.Fatal(err)
			}
			creates, retries := 0, 0
			profile := platform.Registration{ProductModelID: &model, HardwareSN: "H-A", ICCID: "8986000000000000001A"}
			check := func(r platform.Registration) {
				t.Helper()
				if r.ProductModelID == nil || *r.ProductModelID != model || r.HardwareSN != "H-A" || r.ICCID != profile.ICCID {
					t.Fatal("profile was discarded")
				}
			}
			svc.creators[tc.kind] = deviceCreator{
				Create: func(ctx context.Context, in platform.CreateSourceDeviceInput) (platform.CreatedSourceDevice, error) {
					creates++
					check(in.Registration)
					return platform.CreatedSourceDevice{SourceDeviceID: 10, SyncError: "simulated"}, nil
				},
				Retry: func(ctx context.Context, source uuid.UUID, kind string, external int64, actor uuid.UUID, r platform.Registration) (platform.CreatedSourceDevice, error) {
					retries++
					check(r)
					return platform.CreatedSourceDevice{SourceDeviceID: external}, nil
				},
			}
			in := platform.CreateSourceDeviceInput{SourceKind: tc.kind, DataSourceID: uuid.New(), ActorUserID: admin, Registration: platform.Registration{ProductModelID: &invalid}}
			if _, err := svc.CreateSourceDevice(ctx, in); err == nil || creates != 0 {
				t.Fatal("wrong model reached source")
			}
			in.Registration = profile
			result, err := svc.CreateSourceDevice(ctx, in)
			if err != nil || result.SyncError == "" {
				t.Fatal("missing partial success", err)
			}
			if _, err = svc.RetryCreatedSourceDeviceSync(ctx, in.DataSourceID, tc.kind, result.SourceDeviceID, admin, profile); err != nil || creates != 1 || retries != 1 {
				t.Fatal("unexpected second source write", err)
			}
		})
	}
}
