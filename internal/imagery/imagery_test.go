package imagery

import (
	"github.com/google/uuid"
	"testing"
)

func TestCameraRequirements(t *testing.T) {
	unknown := Source{ID: uuid.New(), Type: "unknown"}
	oldA, oldB := Source{uuid.New(), "unknown", true}, Source{uuid.New(), "unknown", true}
	rgb, red, nir := Source{uuid.New(), "rgb", false}, Source{uuid.New(), "red", false}, Source{uuid.New(), "nir", false}
	for _, code := range []string{"vegetation_cover", "gcc", "vegetation_color", "snow_cover"} {
		rule := Requirements(code, []byte(`{"inputs":[{"code":"image"}]}`))
		if !rule.Accepts("image", rgb) || rule.Accepts("image", nir) || rule.Accepts("image", unknown) || rule.Accepts("image", oldA) {
			t.Fatalf("RGB admission %s", code)
		}
	}
	rule := Requirements("ndvi", []byte(`{"inputs":[{"code":"red"},{"code":"nir"}]}`))
	for _, tc := range []struct {
		sources  []Source
		complete bool
	}{
		{[]Source{red, nir}, true}, {[]Source{oldA, oldB}, true}, {[]Source{oldA}, false}, {[]Source{oldA, red}, true}, {[]Source{oldA, rgb}, false}, {[]Source{red, unknown}, false}, {[]Source{red, red}, false},
	} {
		if rule.Match(uuid.New(), "NDVI", tc.sources).Complete != tc.complete {
			t.Errorf("bad NDVI match %v", tc.sources)
		}
	}
	thermal := Requirements("new_processor", []byte(`{"inputs":[{"code":"sensor","image_type":"thermal"}]}`))
	if !thermal.Accepts("sensor", Source{Type: "thermal"}) || thermal.Accepts("sensor", rgb) {
		t.Fatal("manifest ignored")
	}
}
