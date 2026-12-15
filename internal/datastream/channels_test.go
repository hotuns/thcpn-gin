package datastream

import (
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/testdb"
)

func TestChannelsScopedToDevice(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	svc := NewService(db)
	admin := testdb.Admin(t, db)
	a, b, x, y := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run("INSERT INTO devices(id,name,device_type) VALUES($1,'North','standalone'),($2,'South','standalone')", a, b)
	run("INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,'key1','Near','image',$5,'system_admin'),($3,$4,'key1','Far','image',$5,'system_admin')", x, a, y, b, admin)
	filter := channelFilter{search: "key1", page: 1, size: 1, kind: "unknown"}
	rows, total, err := svc.channels(ctx, filter)
	if err != nil || len(rows) != 1 || total != 2 {
		t.Fatal(rows, total, err)
	}
	set := func(d, id uuid.UUID, kind string) error {
		return svc.SetImageTypes(ctx, d, []ImageTypeUpdate{{StreamID: id, Code: "key1", Type: kind, PreviousType: "unknown", PreviousSource: "unknown"}})
	}
	if err := set(b, y, "nir"); err != nil {
		t.Fatal(err)
	}
	pair := y.String()
	change := ImageTypeUpdate{StreamID: x, Code: "key1", Type: "red", PreviousType: "unknown", PreviousSource: "unknown", Pair: &pair}
	if svc.SetImageTypes(ctx, a, []ImageTypeUpdate{change}) == nil {
		t.Fatal("cross-device pair accepted")
	}
	if err := set(a, x, "rgb"); err != nil {
		t.Fatal(err)
	}
	filter.kind = "rgb"
	filter.device = a.String()
	rows, total, err = svc.channels(ctx, filter)
	if err != nil || total != 1 || rows[0].ID != x || rows[0].Review {
		t.Fatal(rows, total, err)
	}
	run("UPDATE data_streams SET name='Replacement' WHERE id=$1", x)
	filter.kind = "review"
	rows, total, err = svc.channels(ctx, filter)
	if err != nil || total != 1 || !rows[0].Review {
		t.Fatal(rows, total, err)
	}

	source := uuid.New()
	run("INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'THCPN','mysql','thcpn','env:NOT_USED',$2)", source, admin)
	snap := func(i int, image string) {
		run("INSERT INTO device_config_snapshots(device_id,data_source_id,adapter_code,external_device_id,external_config_id,image_json) VALUES($1,$2,'thcpn_legacy_mysql',1,$3,$4)", b, source, i, image)
	}
	snap(1, `[{"key":"key1","port_num":1}]`)
	snap(2, `[{"key":"key1","port_num":1,"schedule":"new"}]`)
	filter.device = b.String()
	if _, n, err := svc.channels(ctx, filter); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	snap(3, `[{"key":"key1","port_num":2}]`)
	if _, n, err := svc.channels(ctx, filter); err != nil || n != 1 {
		t.Fatal(n, err)
	}
}
