package device

import (
	"slices"
	"testing"
)

func TestDerivedAbilities(t *testing.T) {
	d := Device{
		SourceFamily: "lorawan_v2",
		Features:     interactionFeatures("gateway", "lorawan_v2", true, false),
		Capabilities: []string{"image_capture", "ndvi_processing", "telemetry", "firmware_update"},
	}
	deriveAbilities(&d, false, true, false)
	if !slices.Equal(d.Capture, []string{"location"}) || len(d.ProcessingOptions) != 0 {
		t.Fatalf("status streams and legacy flags cannot grant measurements or algorithms: %+v", d)
	}
	deriveAbilities(&d, true, false, false)
	if !slices.Equal(d.Capture, []string{"node_telemetry"}) || !slices.Contains(d.Operations, "firmware_update") {
		t.Fatalf("gateway capabilities: %+v", d)
	}
	d = Device{DeviceType: "camera"}
	deriveAbilities(&d, false, false, false)
	if len(d.Capture) != 0 {
		t.Fatal("camera without an active binding")
	}
	deriveAbilities(&d, false, false, true)
	if !slices.Equal(d.Capture, []string{"video_stream"}) {
		t.Fatal("active video binding missing")
	}
}
