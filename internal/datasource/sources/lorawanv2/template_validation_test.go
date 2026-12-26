package lorawanv2

import (
	"encoding/json"
	"testing"
	"thcpn-gin/internal/apperr"
)

func TestTemplatePreservesNative485Commands(t *testing.T) {
	for _, cmd := range []string{"0006010700003826", "010F0013000A02CD0172CB", "aa5510ff"} {
		fields := []any{[]any{"test", "0,1,0,>2i", "mm"}}
		item := []any{cmd, fields}
		variant := map[string]any{"content": []any{[]any{"485", item}}}
		if err := ValidateTemplate(variant, nil, map[string]bool{"test": true}); err != nil || item[0] != cmd {
			t.Fatalf("native command %q: %v, %v", cmd, item, err)
		}
	}
}

func TestInvalidUpstreamSensorConfigRemainsDataSourceError(t *testing.T) {
	for _, raw := range []string{
		`{"content":[["485",["0103",[["temp","0,1,0,>2i","℃"],["temp","1,1,0,>2i","℃"]]]]]}`,
		`{"content":[["485",["0103",[]]]]}`,
		`{"content":[["iic",["SHT30","0x44"]]]}`,
	} {
		if !json.Valid([]byte(raw)) {
			t.Fatalf("test fixture is not valid JSON: %s", raw)
		}
		if _, err := parseLoRaWANV2MetricUnits(json.RawMessage(raw)); apperr.KindOf(err) != apperr.KindDataSource {
			t.Fatalf("malformed source config must remain a data-source error: %v", err)
		}
	}
}
