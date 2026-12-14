package camera

import (
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/deviceclassification"
	"thcpn-gin/internal/testdb"
)

func TestCameraRegistration(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	svc := NewService(db, config.EzvizConfig{})
	var model, wrong uuid.UUID
	if err := db.QueryRow(ctx, `WITH series AS (INSERT INTO product_series(code,name_zh,business_type,target_kind)
 VALUES('cam-series','相机','camera','device') RETURNING id)
 INSERT INTO product_models(series_id,code,name_zh,source_family) SELECT id,'cam-1','视频站','camera' FROM series RETURNING id`).Scan(&model); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, "SELECT id FROM product_models WHERE code='zc500'").Scan(&wrong); err != nil {
		t.Fatal(err)
	}
	input := CreateInput{ActorUserID: admin, Name: "视频站", DeviceSerial: "CAMERA-A", Registration: deviceclassification.Registration{ProductModelID: &wrong, HardwareSN: "H-1"}}
	if _, err := svc.Create(ctx, input); err == nil {
		t.Fatal("accepted wrong model")
	}
	input.Registration.ProductModelID = &model
	created, err := svc.Create(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	d := created.Device
	if d.ProductModelID == nil || *d.ProductModelID != model || d.HardwareSN == nil || *d.HardwareSN != "H-1" || d.LifecycleStatus != "inbound" {
		t.Fatal("incorrect camera registration")
	}
	var count int
	if err := db.QueryRow(ctx, "SELECT count(*) FROM devices WHERE name='视频站'").Scan(&count); err != nil || count != 1 {
		t.Fatal("partial camera registration", count, err)
	}
}
