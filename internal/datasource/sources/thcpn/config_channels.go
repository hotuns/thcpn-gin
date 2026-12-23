package thcpn

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strconv"
	"strings"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
)

// A few unconfigured stations use {} for an empty list. Only normalize
// empty objects in the editor, leaving nonempty dictionaries intact.
func channelList(raw json.RawMessage) json.RawMessage {
	if bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) && platform.JsonSemanticallyEqual(raw, []byte("{}")) {
		return json.RawMessage("[]")
	}
	return raw
}

// Some source records predate the short wire field names. Expose one shape
// to the editor; never infer a connection from a command or array position.
func canonicalSensors(raw json.RawMessage) (json.RawMessage, error) {
	raw = channelList(raw)
	if !bytes.Contains(raw, []byte("_interface_")) || !bytes.HasPrefix(bytes.TrimSpace(raw), []byte("[")) {
		return raw, nil
	}
	var sensors []map[string]any
	if err := decodeConfig(raw, &sensors); err != nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "THCPN 传感器配置格式无效")
	}
	for _, s := range sensors {
		for old, current := range map[string]string{
			"hardware_interface_type": "port", "software_interface_type": "sensor",
			"hardware_interface_channel": "port_num",
		} {
			if value, exists := s[old]; exists {
				if _, explicit := s[current]; !explicit {
					s[current] = value
				}
				delete(s, old)
			}
		}
		// Only the selected port belongs to a deployed sensor.
		delete(s, "allowed_hardware_interface_channels")
		delete(s, "sensor_id")
	}
	return json.Marshal(sensors)
}

// Use one connection format for new channels. On an existing device a label
// edit must neither invent a port nor erase wiring missing from the request.
func checkConnection(next, old map[string]any, sensor bool) error {
	fields := []string{"port", "port_num"}
	if sensor {
		fields = append(fields, "sensor")
	}
	changed := old == nil
	for _, key := range fields {
		previous, had := old[key]
		value, given := next[key]
		if !given && had {
			next[key] = previous
		} else if given && (!had || !reflect.DeepEqual(value, previous)) {
			changed = true
		}
	}
	if !changed {
		return nil
	}
	port, _ := next["port"].(string)
	driver, _ := next["sensor"].(string)
	if strings.TrimSpace(port) == "" || sensor && strings.TrimSpace(driver) == "" {
		if sensor {
			return apperr.New(apperr.KindInvalidArgument, "请填写传感器的接口和驱动")
		}
		return apperr.New(apperr.KindInvalidArgument, "请填写相机接口")
	}
	number, ok := next["port_num"].(json.Number)
	if !ok {
		// A device can have an existing string-valued port. Keep its type.
		if _, legacy := old["port_num"].(string); legacy {
			value, _ := next["port_num"].(string)
			number = json.Number(value)
		}
	}
	if _, err := strconv.ParseUint(string(number), 10, 32); err != nil {
		return apperr.New(apperr.KindInvalidArgument, "端口编号必须是非负整数")
	}
	return nil
}

var cameraLabels = []string{"name", "desc", "sensorType"}

func readChannels(raw json.RawMessage) ([]map[string]any, map[string]int, error) {
	var channels []map[string]any
	if len(raw) > 0 {
		if err := decodeConfig(channelList(raw), &channels); err != nil {
			return nil, nil, apperr.New(apperr.KindInvalidArgument, "图片通道配置格式无效")
		}
	}
	counts := map[string]int{}
	for _, ch := range channels {
		key, _ := ch["key"].(string)
		counts[key]++
	}
	return channels, counts, nil
}

// Camera keys can also be sensor keys. Keep the two label sets independent.
func (m configMetadata) projectImages(raw json.RawMessage) (json.RawMessage, error) {
	raw = channelList(raw)
	if len(m.Fields) == 0 {
		return raw, nil
	}
	channels, counts, err := readChannels(raw)
	if err != nil {
		return nil, err
	}
	applied := false
	for _, ch := range channels {
		key, _ := ch["key"].(string)
		if counts[key] != 1 {
			continue
		}
		for _, field := range cameraLabels {
			if value, ok := m.Fields[key].Camera[field]; ok {
				ch[field] = value
				applied = true
			}
		}
	}
	if !applied {
		return raw, nil
	}
	return json.Marshal(channels)
}

func (m configMetadata) splitImages(previous, incoming json.RawMessage, versioned bool) (json.RawMessage, []string, error) {
	effective := previous
	if versioned {
		var err error
		effective, err = m.projectImages(previous)
		if err != nil {
			return nil, nil, err
		}
	}
	if platform.JsonSemanticallyEqual(effective, incoming) {
		return previous, nil, nil
	}
	old, oldCounts, err := readChannels(previous)
	if err != nil {
		return nil, nil, err
	}
	channels, counts, err := readChannels(incoming)
	if err != nil {
		return nil, nil, err
	}
	byKey := map[string][]map[string]any{}
	for _, ch := range old {
		key, _ := ch["key"].(string)
		byKey[key] = append(byKey[key], ch)
	}
	var changed []string
	for _, ch := range channels {
		key, _ := ch["key"].(string)
		if key == "" || key != strings.TrimSpace(key) {
			return nil, nil, apperr.New(apperr.KindInvalidArgument, "图片通道 Key 不能为空或带首尾空格")
		}
		if len(key) > 8 && oldCounts[key] == 0 {
			return nil, nil, apperr.New(apperr.KindInvalidArgument, "THCPN 图片通道 Key 最多 8 字节，请缩短后再保存")
		}
		if counts[key] > 1 && counts[key] > oldCounts[key] {
			return nil, nil, apperr.New(apperr.KindInvalidArgument, "图片通道 Key 重复："+key)
		}
		var prior map[string]any
		if matches := byKey[key]; len(matches) > 0 {
			prior = matches[0]
			byKey[key] = matches[1:]
		}
		if err := checkConnection(ch, prior, false); err != nil {
			return nil, nil, err
		}
		// Picker choices are never part of a new camera's wire protocol.
		if ports, ok := prior["port_nums"]; ok {
			ch["port_nums"] = ports
		} else {
			delete(ch, "port_nums")
		}
		fields := m.Fields[key]
		labels, err := splitLabels(ch, prior, fields.Camera, cameraLabels, versioned)
		if err != nil {
			return nil, nil, err
		}
		if !reflect.DeepEqual(fields.Camera, labels) {
			if oldCounts[key] > 1 || counts[key] > 1 {
				return nil, nil, apperr.New(apperr.KindConflict, "图片通道 Key 重复，无法唯一匹配平台资料："+key)
			}
			fields.Camera = labels
			m.Fields[key] = fields
			changed = append(changed, key)
		}
	}
	if len(channels) == 0 && len(old) == 0 {
		return previous, changed, nil
	}
	wire, err := json.Marshal(channels)
	return wire, changed, err
}

func (m configMetadata) streamSpecs(config thcpnExternalConfig, deviceType string) ([]thcpnStreamSpec, error) {
	data, err := m.project(config.Data)
	if err != nil {
		return nil, err
	}
	images, err := m.projectImages(config.Image)
	if err != nil {
		return nil, err
	}
	return buildTHCPNStreamSpecsForDevice(config.DeviceID, deviceType, data, images)
}
