package processing

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/media"
)

func TestImageWindowsPreserveCrossBoundaryPairs(t *testing.T) {
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	day := 24 * time.Hour
	boundary := start.Add(day)
	end := boundary.Add(day)
	red, nir := uuid.New(), uuid.New()
	inputs := []TaskInput{{SlotCode: "red", SourceID: &red}, {SlotCode: "nir", SourceID: &nir}}
	source := map[uuid.UUID][]media.Item{
		red: {{ID: "a", CapturedAt: boundary.Add(-time.Second)}, {ID: "b", CapturedAt: boundary}, {ID: "c", CapturedAt: end}},
		nir: {{ID: "d", CapturedAt: boundary.Add(time.Second)}, {ID: "e", CapturedAt: end}},
	}
	list := func(_ context.Context, q media.QueryInput) (media.ListResult, error) {
		if q.EndTime.Sub(q.StartTime) > day || q.StartTime.Before(start) || q.EndTime.After(end) {
			t.Fatal("invalid window", q)
		}
		var all []media.Item
		for _, item := range source[*q.DataStreamID] {
			if !item.CapturedAt.Before(q.StartTime) && !item.CapturedAt.After(q.EndTime) {
				all = append(all, item)
			}
		}
		result := media.ListResult{PageSize: 1, Total: len(all)}
		if q.Page <= len(all) {
			result.Items = all[q.Page-1 : q.Page]
		}
		return result, nil
	}
	var seen string
	for _, from := range []time.Time{start, boundary} {
		streams, err := readImageWindow(t.Context(), list, inputs, start, end, from, from.Add(day), day, 2*time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		for _, image := range streams["red"] {
			pair, ok := nearestMedia(streams["nir"], image.CapturedAt, 2*time.Minute)
			if !ok {
				t.Fatal("lost pair", image.ID)
			}
			seen += image.ID + pair.ID
		}
	}
	if seen != "adbdce" {
		t.Fatalf("pairs: %s", seen)
	}
}
