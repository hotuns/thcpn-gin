package thcpn

import (
	"maps"
	"strings"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
)

// Native params retain proprietary protocol extensions. Legacy templates can
// still contain info inline; do not mutate the stored template when reading it.
func protocolParams(params map[string]any) map[string]any {
	var out map[string]any
	if decodeConfig(platform.MustJSON(params), &out) != nil {
		return params
	}
	for _, field := range platform.MetricMapsFromParams(out) {
		// Some early templates stored presentation fields directly on the entry.
		for _, name := range metricLabels {
			delete(field, name)
		}
		if info, ok := field["info"].(map[string]any); ok {
			for _, name := range metricLabels {
				delete(info, name)
			}
			if len(info) == 0 {
				delete(field, "info")
			}
		}
	}
	return out
}

func ProjectTemplate(item platform.SensorTemplate, _ *string) map[string]any {
	return map[string]any{
		"port": item.Port, "sensor": item.Driver, "port_num": item.PortNum,
		"params": protocolParams(item.Params),
	}
}

// Preserve legacy labels when a client only supplied a partial metrics list.
// Proprietary params and decode stay exclusively with the protocol.
func templateMetrics(input platform.SensorTemplateWriteInput) []map[string]any {
	native := platform.MetricMapsFromParams(input.Params)
	byKey := map[string]map[string]any{}
	for _, entry := range native {
		info, _ := entry["info"].(map[string]any)
		merged := maps.Clone(entry)
		maps.Copy(merged, info)
		byKey[platform.StringValue(entry["key"])] = merged
	}
	metrics := input.Metrics
	if len(metrics) == 0 {
		metrics = native
	}
	out := make([]map[string]any, 0, len(metrics))
	for _, metric := range metrics {
		key := platform.StringValue(metric["key"])
		display := map[string]any{"key": key}
		if code, ok := metric["standard_code"]; ok {
			display["standard_code"] = code
		}
		info := map[string]any{}
		overrides, _ := metric["info"].(map[string]any)
		for _, label := range metricLabels {
			if value, ok := overrides[label]; ok {
				info[label] = value
			} else if value, ok := metric[label]; ok {
				info[label] = value
			} else if value, ok := byKey[key][label]; ok {
				info[label] = value
			}
		}
		if len(info) > 0 {
			display["info"] = info
		}
		out = append(out, display)
	}
	return out
}

// Split after validation so old clients may keep sending combined contents.
func SplitTemplate(input *platform.SensorTemplateWriteInput) error {
	input.Port = strings.TrimSpace(input.Port)
	input.Driver = strings.TrimSpace(input.Driver)
	if input.Port == "" || input.Driver == "" || input.PortNum < 0 {
		return apperr.New(apperr.KindInvalidArgument, "THCPN 模板须填写接口、驱动和非负端口编号")
	}
	if len(platform.MetricMapsFromParams(input.Params)) == 0 {
		return apperr.New(apperr.KindInvalidArgument, "THCPN 模板须配置至少一个上报 Key")
	}
	if input.PortNums == nil {
		input.PortNums = []int{}
	}
	input.Metrics = templateMetrics(*input)
	input.Params = protocolParams(input.Params)
	input.Variants = maps.Clone(input.Variants)
	variant := maps.Clone(input.Variants[platform.SourceFamilyTHCPN])
	if variant != nil {
		variant["port"], variant["driver"] = input.Port, input.Driver
		variant["port_num"], variant["port_nums"] = input.PortNum, input.PortNums
		variant["params"] = input.Params
		input.Variants[platform.SourceFamilyTHCPN] = variant
	}
	return nil
}
func SourceTemplateVariant(input platform.SensorTemplateWriteInput) map[string]map[string]any {
	return map[string]map[string]any{"thcpn": {"port": input.Port, "port_num": input.PortNum, "port_nums": input.PortNums, "driver": input.Driver, "params": input.Params}}
}
