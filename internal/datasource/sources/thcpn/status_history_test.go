package thcpn

import (
	"database/sql/driver"
	"testing"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/datasource/platform/statisticstest"
	"time"
)

func TestAttributeHistoryAcrossMonths(t *testing.T) {
	start := time.Date(2026, 10, 31, 15, 59, 59, 0, time.UTC)
	end := time.Date(2026, 12, 1, 0, 0, 0, 0, platform.LegacySourceLocation)
	step := func(name string, limit int64, rows ...[]driver.Value) statisticstest.Step {
		return statisticstest.Step{Contains: []string{"SELECT ts, value FROM device_attribute_" + name, "device_id = ? AND attribute = ?", "deleted_at IS NULL", "ts >= ? AND ts <= ?", "ORDER BY ts, id LIMIT ?"}, Args: []driver.Value{int64(7), "battery", start, end, limit}, Columns: []string{"ts", "value"}, Rows: rows}
	}
	db := statisticstest.New(t, step("202610", 50001, []driver.Value{start, "0"}, []driver.Value{start, "NaN"}, []driver.Value{start, nil}),
		step("202612", 49998, []driver.Value{end, " 12.34 "}))
	tables := map[string]bool{"device_attribute_202610": true, "device_attribute_202612": true}
	pts, err := readAttributeHistory(t.Context(), db, tables, 7, "battery", start, end)
	if err != nil || len(pts) != 2 || pts[0].Value != 0 || pts[1].Value != 12.34 || pts[1].Timestamp != end.UTC() {
		t.Fatalf("points=%v err=%v", pts, err)
	}
}
