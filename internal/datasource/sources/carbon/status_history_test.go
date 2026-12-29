package carbon

import (
	"database/sql/driver"
	"testing"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/datasource/platform/statisticstest"
	"time"
)

func TestInformationHistory(t *testing.T) {
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, platform.LegacySourceLocation)
	end := start.Add(6 * time.Hour)
	db := statisticstest.New(t, statisticstest.Step{
		Contains: []string{"SELECT created_at, `signal` FROM device_informations", "device_id = ? AND deleted_at IS NULL", "created_at >= ? AND created_at <= ?", "ORDER BY created_at, id LIMIT ?"},
		Args:     []driver.Value{int64(17), start, end, int64(50001)}, Columns: []string{"created_at", "signal"},
		Rows: [][]driver.Value{{start, "0"}, {start.Add(time.Hour), "99"}, {end, "-77"}, {end, "--"}}},
		statisticstest.Step{Contains: []string{"SELECT created_at, battery FROM device_informations"}, Columns: []string{"created_at", "battery"}, Rows: [][]driver.Value{{start, "22.48"}}})
	if _, err := readInformationHistory(t.Context(), db, 17, "iccid", start, end); err == nil {
		t.Fatal("accepted invalid metric")
	}
	pts, err := readInformationHistory(t.Context(), db, 17, "signal", start, end)
	if err != nil || len(pts) != 3 || pts[0].Value != 0 || pts[1].Quality != "unknown" || pts[2].Value != -77 || pts[0].Timestamp != start.UTC() {
		t.Fatalf("points=%v err=%v", pts, err)
	}
	pts, err = readInformationHistory(t.Context(), db, 17, "battery", start, end)
	if err != nil || len(pts) != 1 || pts[0].Value != 22.48 {
		t.Fatalf("points=%v err=%v", pts, err)
	}
}
