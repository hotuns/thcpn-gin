package export

import (
	"encoding/json"
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/db/sqlc"
)

func TestStationImageSelection(t *testing.T) {
	a, b := uuid.New(), uuid.New()
	stream := sqlc.DataStream{ID: a, Type: "image", Status: "active"}
	if !selectedMediaStream(stream, nil) || !selectedMediaStream(stream, []uuid.UUID{b, a}) || selectedMediaStream(stream, []uuid.UUID{b}) || selectedMediaStream(stream, []uuid.UUID{}) {
		t.Fatal("image channel selection")
	}
	stream.Status = "disabled"
	if selectedMediaStream(stream, []uuid.UUID{a}) {
		t.Fatal("disabled image selected")
	}
	stream.Status = "active"
	stream.Type = "telemetry"
	if selectedMediaStream(stream, []uuid.UUID{a}) {
		t.Fatal("telemetry selected as image")
	}
	base := map[string]any{"device_ids": []string{uuid.NewString()}, "start_time": "2026-01-01T00:00:00Z", "end_time": "2026-01-02T00:00:00Z", "include_images": true}
	for _, ids := range [][]uuid.UUID{{}, {a}} {
		base["image_stream_ids"] = ids
		raw, _ := json.Marshal(base)
		cfg, err := parseBatchExportConfig(raw)
		if len(ids) == 0 && err == nil || len(ids) > 0 && (err != nil || len(cfg.ImageStreamIDs) != 1 || cfg.ImageStreamIDs[0] != a) {
			t.Fatal("invalid channel selection", err)
		}
	}
}
