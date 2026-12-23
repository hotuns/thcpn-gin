package datastream

import (
	"regexp"
	"strconv"
	"strings"
	"thcpn-gin/internal/standardmetric"
)

var burial = regexp.MustCompile(`([0-9]+(?:\.[0-9]+)?)\s*(?:cm|厘米)`)

// Suggestions require a descriptive label and compatible unit. Never infer from the source Key.
func suggest(label, unit string) *standardmetric.Details {
	name := strings.ToLower(label)
	u := strings.NewReplacer("℃", "°c", " ", "", "µ", "μ", "³", "3", "²", "2").Replace(strings.ToLower(strings.TrimSpace(unit)))
	has := func(tokens ...string) bool {
		for _, word := range tokens {
			if strings.Contains(name, word) {
				return true
			}
		}
		return false
	}
	if has("最高", "最低", "极大", "最大", "最小", "温差", "平均", "累计", "预报", "变化率", "同一配置") {
		return nil
	}
	celsius := u == "°c" || u == "c" || u == "摄氏度"
	var codes []string
	match := func(condition bool, code string) {
		if condition {
			codes = append(codes, code)
		}
	}
	match(has("空气温度", "气温") && celsius, "air_temp")
	match(has("水温") && celsius, "water_temp")
	match(has("土壤温度", "土温") && celsius, "soil_temp")
	match(has("土壤") && has("水分", "湿度", "含水") && !has("相对湿度") && u == "%", "soil_water")
	match(has("相对湿度") && !has("土壤") && u == "%", "humidity")
	match(has("风速") && u == "m/s", "wind")
	match(has("风向") && (u == "°" || u == "度"), "wind_direction")
	match(has("气压") && u == "hpa", "pressure")
	match(has("照度", "光照") && (u == "lx" || u == "lux"), "light")
	match(has("总辐射") && u == "w/m2", "solar")
	match(has("光合有效辐射") && (u == "μmol/(m2·s)" || u == "μmol/m2/s"), "par")
	match(has("二氧化碳", "co2", "co₂") && u == "ppm" && !has("明室", "暗室"), "co2")
	match(has("明室") && has("二氧化碳", "co2", "co₂") && u == "ppm", "co2_light_chamber")
	match(has("暗室") && has("二氧化碳", "co2", "co₂") && u == "ppm", "co2_dark_chamber")
	match(has("pm2.5", "pm25") && u == "μg/m3", "pm25")
	match(has("pm10") && u == "μg/m3", "pm10")
	match(has("总悬浮颗粒物", "tsp") && u == "μg/m3", "tsp")
	match(has("能见度") && u == "m", "visibility")
	match(has("降雨量") && u == "mm", "rain")
	if len(codes) != 1 {
		return nil
	}
	d := &standardmetric.Details{Code: codes[0]}
	if matches := burial.FindAllStringSubmatch(name, 2); len(matches) == 1 && strings.HasPrefix(d.Code, "soil_") && !has("高度", "～", "~", "-", "至") {
		if depth, err := strconv.ParseFloat(matches[0][1], 64); err == nil && depth <= 1000000 {
			d.Depth = &depth
		}
	}
	for _, word := range []string{"板下", "板间", "板前", "板后", "林内", "林外"} {
		if has(word) {
			if d.Position != "" {
				d.Position = ""
				break
			}
			d.Position = word
		}
	}
	return d
}
