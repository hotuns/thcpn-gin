package thcpn

import (
	"database/sql/driver"
	"testing"
	"time"

	"thcpn-gin/internal/datasource/platform/statisticstest"
)

func TestReadConfigHistory(t *testing.T) {
	now := time.Now().UTC()
	db := statisticstest.New(t, statisticstest.Step{
		Contains: []string{"FROM device_config WHERE device_id = ? AND deleted_at IS NULL", "id < ?", "ORDER BY id DESC LIMIT ?"},
		Args:     []driver.Value{int64(42), int64(120), int64(120), int64(11)},
		Columns:  []string{"id", "device_id", "data", "image", "control", "version", "uuid", "is_mg", "created_at", "updated_at"},
		Rows:     [][]driver.Value{{int64(111), int64(42), "[]", "[]", "{}", "1.0", nil, int64(0), now, nil}},
	}, statisticstest.Step{
		Args:    []driver.Value{int64(42), int64(0), int64(0), int64(11)},
		Columns: []string{"id"},
	})
	rows, err := readConfigHistory(t.Context(), db, 42, 120)
	if err != nil || len(rows) != 1 || rows[0].DeviceID != 42 || rows[0].ID != 111 || rows[0].CreatedAt == nil || !rows[0].CreatedAt.Equal(now) || string(rows[0].ControlJSON) != "{}" {
		t.Fatalf("config=%+v err=%v", rows, err)
	}
	empty, err := readConfigHistory(t.Context(), db, 42, 0)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty=%v err=%v", empty, err)
	}
}
