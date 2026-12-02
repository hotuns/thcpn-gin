package thcpn

import (
	"strings"
	"testing"

	"github.com/google/uuid"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/testdb"
)

func TestLongRangeReadsAcrossCutoverAndNewYear(t *testing.T) {
	ctx := t.Context()
	db, dsn := testdb.MySQL(t, "longrange_"+strings.ReplaceAll(uuid.NewString(), "-", ""))
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE TABLE device_data_index(tb_name VARCHAR(64),start_at DATETIME,end_at DATETIME)")
	exec("CREATE TABLE device_data_148(id BIGINT PRIMARY KEY AUTO_INCREMENT, device_id BIGINT, type VARCHAR(10), ts DATETIME(6), deleted_at DATETIME, data JSON)")
	exec("INSERT INTO device_data_index VALUES ('device_data_148','2026-01-01','2026-06-30 23:59:59')")
	for i := 0; i < 7; i++ {
		month := statisticsTime("2026-07-01 00:00:00").AddDate(0, i, 0)
		exec("CREATE TABLE device_data_" + month.Format("200601") + " LIKE device_data_148")
	}
	insert := func(table, ts, kind, data string) {
		exec("INSERT INTO "+table+"(device_id,ts,type,data) VALUES(42,?,?,?)", ts, kind, data)
	}
	insert("device_data_148", "2026-06-30 23:59:59.999999", "image", `{"cam":"old.jpg"}`)
	insert("device_data_202607", "2026-07-01 00:00:00", "image", `{"cam":"new.jpg"}`)
	insert("device_data_202612", "2026-12-31 23:55:00", "data", `{}`)
	insert("device_data_202612", "2026-12-31 23:56:00", "data", `{"temp":"invalid"}`)
	insert("device_data_202612", "2026-12-31 23:57:00", "data", `{"temp":0}`)
	insert("device_data_202701", "2027-01-01 00:00:00", "data", `{"temp":2}`)
	runtime := Runtime{newTestRuntime(staticResolver(dsn))}
	t.Cleanup(runtime.Close)
	family := "thcpn"
	source := platform.DataSource{ID: uuid.New(), Type: "mysql", Status: "active", SourceFamily: &family}
	start, end := statisticsTime("2026-01-02 00:00:00").UTC(), statisticsTime("2027-01-01 00:00:00").UTC()
	binding := platform.DataStreamBinding{PayloadType: "columns", AdapterConfigJSON: []byte(`{"external_device_id":42,"json_key":"temp"}`)}
	result, err := runtime.QueryThcpnLegacyMySQLTelemetry(ctx, source, platform.TelemetryQuery{Binding: binding, Start: start, End: end, Limit: 2})
	if err != nil || len(result.Points) != 2 || result.Points[0].Value != 0 || !result.Points[1].Timestamp.Equal(end) {
		t.Fatalf("long range points: %+v %v", result, err)
	}
	binding.PayloadType = "media"
	binding.AdapterConfigJSON = []byte(`{"external_device_id":42,"image_key":"cam"}`)
	for i, want := range []string{"new.jpg", "old.jpg"} {
		images, err := runtime.QueryThcpnLegacyMySQLMedia(ctx, source, platform.MediaQuery{Binding: binding, Start: start, End: end, Page: i + 1, PageSize: 1})
		if err != nil || images.Total != 2 || len(images.Items) != 1 || !strings.HasSuffix(images.Items[0].ObjectKey, want) {
			t.Fatalf("page %d: %+v %v", i+1, images, err)
		}
	}
}
