package thcpn

import (
	"database/sql/driver"
	"fmt"
	"testing"
	"thcpn-gin/internal/datasource/platform/statisticstest"
	"time"
)

func TestTelemetryRangeAcrossLegacyAndMonthlyStorage(t *testing.T) {
	start, end := statisticsTime("2026-01-02 00:00:00"), statisticsTime("2026-12-01 00:00:00")
	cfg, err := parseTHCPNLegacyTelemetryConfig([]byte(`{"external_device_id":3094,"json_key":"temp"}`))
	if err != nil {
		t.Fatal(err)
	}
	var steps []statisticstest.Step
	for month := 1; month <= 6; month++ {
		steps = append(steps, statisticstest.Step{Contains: []string{"device_data_index"}, Columns: []string{"tb_name"}, Rows: [][]driver.Value{{fmt.Sprintf("device_data_%d", 147+month)}}})
	}
	ranges, err := observationShardRanges(t.Context(), statisticstest.New(t, steps...), cfg, start, end)
	if err != nil || len(ranges) != 12 {
		t.Fatalf("ranges=%v err=%v", ranges, err)
	}
	for i, r := range ranges {
		want := fmt.Sprintf("device_data_%d", 148+i)
		if i >= 6 {
			want = fmt.Sprintf("device_data_2026%02d", i+1)
		}
		if r.Name != want || (i > 0 && !ranges[i-1].end.Add(time.Microsecond).Equal(r.start)) {
			t.Fatalf("month %d: %+v", i+1, r)
		}
	}
	if !ranges[0].start.Equal(start) || !ranges[11].end.Equal(end) {
		t.Fatalf("incorrect bounds: %v", ranges)
	}
}
