package processing

import (
	"encoding/json"
	"testing"
)

func TestValidatePlanParameters(t *testing.T) {
	manifest := json.RawMessage(`{"parameters":{"type":"object","required":["threshold"],"properties":{"threshold":{"type":"number"},"enabled":{"type":"boolean"}},"additionalProperties":false}}`)
	for _, test := range []struct {
		name       string
		parameters string
		wantError  bool
	}{
		{name: "valid", parameters: `{"threshold":0.5,"enabled":true}`},
		{name: "missing required", parameters: `{"enabled":true}`, wantError: true},
		{name: "wrong type", parameters: `{"threshold":"0.5"}`, wantError: true},
		{name: "unknown parameter", parameters: `{"threshold":0.5,"formula":"x"}`, wantError: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := validatePlanParameters(manifest, json.RawMessage(test.parameters))
			if (err != nil) != test.wantError {
				t.Fatalf("validatePlanParameters() error = %v, wantError %v", err, test.wantError)
			}
		})
	}
}

func TestSnowPlanParameterBounds(t *testing.T) {
	manifest := json.RawMessage(`{"parameters":{"properties":{"min_blue":{"type":"integer","minimum":1,"maximum":255},"max_saturation":{"type":"number","minimum":0,"maximum":1}}}}`)
	for _, raw := range []string{`{}`, `{"min_blue":1,"max_saturation":0}`, `{"min_blue":255,"max_saturation":1}`} {
		if err := validatePlanParameters(manifest, json.RawMessage(raw)); err != nil {
			t.Fatal(raw, err)
		}
	}
	for _, raw := range []string{`{"min_blue":0}`, `{"min_blue":256}`, `{"min_blue":120.5}`, `{"max_saturation":-0.1}`, `{"max_saturation":1.1}`} {
		if err := validatePlanParameters(manifest, json.RawMessage(raw)); err == nil {
			t.Fatal("accepted", raw)
		}
	}
}
