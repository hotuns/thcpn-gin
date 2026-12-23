package thcpn

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"maps"
	"reflect"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/db/sqlc"
)

// Overrides belong to a source mapping and its original wire keys, never to a
// template, the sensor's array index or the currently displayed metric name.
type metricFields struct {
	Info   map[string]any `json:"info,omitempty"`
	Sensor map[string]any `json:"sensor,omitempty"`
	Camera map[string]any `json:"camera,omitempty"`
}
type configMetadata struct {
	RefID    uuid.UUID               `json:"ref_id"`
	Revision int64                   `json:"revision"`
	Fields   map[string]metricFields `json:"fields"`
}

func decodeConfig(raw []byte, value any) error {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	return d.Decode(value)
}

func loadMetadata(ctx context.Context, q *sqlc.Queries, source, device uuid.UUID, external int64) (configMetadata, error) {
	row, err := q.GetTHCPNConfigMetadata(ctx, sqlc.GetTHCPNConfigMetadataParams{
		DeviceID: device, DataSourceID: source, ExternalKey: strconv.FormatInt(external, 10),
	})
	if err != nil {
		return configMetadata{}, platform.MapNotFoundOrInternal(err, "read THCPN metric metadata")
	}
	m := configMetadata{RefID: row.SourceRefID, Revision: row.Revision}
	if err := decodeConfig(row.Fields, &m.Fields); err != nil {
		return m, apperr.Wrap(apperr.KindInternal, "parse THCPN metric metadata", err)
	}
	return m, nil
}

func metadataConflict() error {
	return apperr.New(apperr.KindConflict, "平台指标资料已变更，请重新读取配置后再保存")
}

func (m configMetadata) save(ctx context.Context, q *sqlc.Queries) error {
	_, err := q.SaveTHCPNConfigMetadata(ctx, sqlc.SaveTHCPNConfigMetadataParams{
		SourceRefID: m.RefID, ExpectedRevision: m.Revision, Fields: platform.MustJSON(m.Fields),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return metadataConflict()
	}
	if err != nil {
		return platform.MapWriteError(err, "save THCPN metric metadata")
	}
	return nil
}

// Keep any unrecognized firmware extensions in the source document. Do not
// synthesize missing fields or normalize a null command to an empty string.
var sensorLabels = []string{"sensorType", "description", "desc", "sensor_type", "port_nums"}
var metricLabels = []string{"name", "unit", "type", "index", "min", "max"}

type editorMetric struct {
	key             string
	sensor, content map[string]any
	sensorIndex     int
	legacy          bool
}

func readMetrics(raw json.RawMessage) (any, []editorMetric, error) {
	var doc any
	if err := decodeConfig(raw, &doc); err != nil {
		return nil, nil, err
	}
	var items []editorMetric
	switch data := doc.(type) {
	case []any:
		for index, s := range data {
			sensor, _ := s.(map[string]any)
			params, _ := sensor["params"].(map[string]any)
			contents, _ := params["contents"].([]any)
			for _, c := range contents {
				obj, _ := c.(map[string]any)
				if key, ok := obj["key"].(string); ok && key != "" {
					items = append(items, editorMetric{key: key, sensor: sensor, content: obj, sensorIndex: index})
				}
			}
		}
	case map[string]any:
		for key, v := range data {
			if entry, ok := v.(map[string]any); ok && entry["type"] != "image" {
				items = append(items, editorMetric{key: key, content: entry, legacy: true})
			}
		}
	}
	return doc, items, nil
}

func (e editorMetric) info() map[string]any {
	if e.legacy {
		result := map[string]any{}
		if v, ok := e.content["desc"]; ok {
			result["name"] = v
		}
		if v, ok := e.content["unit"]; ok {
			result["unit"] = v
		}
		return result
	}
	info, _ := e.content["info"].(map[string]any)
	return info
}

func (e editorMetric) apply(fields metricFields) {
	if e.legacy {
		if v, ok := fields.Info["name"]; ok {
			e.content["desc"] = v
		}
		if v, ok := fields.Info["unit"]; ok {
			e.content["unit"] = v
		}
		return
	}
	// Only project display fields. The source is authoritative for the bus,
	// driver and port even if an older override contains one of those keys.
	for _, k := range sensorLabels {
		if value, ok := fields.Sensor[k]; ok {
			e.sensor[k] = value
		}
	}
	if len(fields.Info) > 0 {
		info := e.info()
		if info == nil {
			info = map[string]any{}
			e.content["info"] = info
		}
		maps.Copy(info, fields.Info)
	}
}

func (m configMetadata) project(raw json.RawMessage) (json.RawMessage, error) {
	raw, err := canonicalSensors(raw)
	if err != nil {
		return nil, err
	}
	if len(m.Fields) == 0 {
		return raw, nil
	}
	doc, items, err := readMetrics(raw)
	if err != nil {
		return nil, err
	}
	counts := map[string]int{}
	for _, e := range items {
		counts[e.key]++
	}
	for _, e := range items {
		if counts[e.key] == 1 {
			e.apply(m.Fields[e.key])
		}
	}
	return json.Marshal(doc)
}

// Diff against the effective editor view, but put the original source fields
// back before comparing firmware. Omitting a display field preserves its value.
func splitLabels(next, source, saved map[string]any, names []string, versioned bool) (map[string]any, error) {
	result := maps.Clone(saved)
	for _, k := range names {
		value, ok := next[k]
		original, had := source[k]
		if !ok {
			if had {
				next[k] = original
			}
			continue
		}
		current, overridden := saved[k]
		if !overridden {
			current = original
		}
		if !reflect.DeepEqual(value, current) && (versioned || !reflect.DeepEqual(value, original)) {
			switch k {
			case "name", "unit", "sensorType", "desc", "type":
				label, ok := value.(string)
				if !ok {
					return nil, apperr.New(apperr.KindInvalidArgument, "平台名称、单位和型号须为文本")
				}
				value = strings.TrimSpace(label)
			}
			if result == nil {
				result = map[string]any{}
			}
			result[k] = value
		}
		if had {
			next[k] = original
		} else {
			delete(next, k)
		}
	}
	return result, nil
}

func (m configMetadata) split(previous, incoming json.RawMessage, versioned bool) (json.RawMessage, []string, error) {
	original := previous
	previous, err := canonicalSensors(previous)
	if err != nil {
		return nil, nil, err
	}
	incoming, err = canonicalSensors(incoming)
	if err != nil {
		return nil, nil, err
	}
	effective := previous
	if versioned {
		effective, err = m.project(previous)
		if err != nil {
			return nil, nil, err
		}
	}
	if platform.JsonSemanticallyEqual(effective, incoming) {
		return original, nil, nil
	}
	_, old, err := readMetrics(previous)
	if err != nil {
		return nil, nil, err
	}
	doc, items, err := readMetrics(incoming)
	if err != nil {
		return nil, nil, err
	}
	if sensors, ok := doc.([]any); ok {
		for _, value := range sensors {
			sensor, _ := value.(map[string]any)
			params, _ := sensor["params"].(map[string]any)
			contents, _ := params["contents"].([]any)
			if len(contents) == 0 {
				return nil, nil, apperr.New(apperr.KindInvalidArgument, "每个传感器须配置至少一个上报 Key")
			}
		}
	}

	// Pick the original sensor by wire key, even if the first field was
	// removed, or another field was inserted ahead of it.
	byKey := map[string][]editorMetric{}
	for _, e := range old {
		byKey[e.key] = append(byKey[e.key], e)
	}
	counts := map[string]int{}
	for _, e := range items {
		counts[e.key]++
	}
	headers := map[int]editorMetric{}
	seen := map[string]int{}
	for _, e := range items {
		n := seen[e.key]
		seen[e.key]++
		if e.legacy || headers[e.sensorIndex].sensor != nil {
			continue
		}
		if candidates := byKey[e.key]; n < len(candidates) {
			headers[e.sensorIndex] = candidates[n]
		}
	}

	// Restore each sensor header just once. New wire keys on a sensor inherit
	// its platform labels without removing its original driver extensions.
	sensorFields := map[int]map[string]any{}
	clear(seen)
	var changed []string
	for _, e := range items {
		candidates := byKey[e.key]
		prior := editorMetric{}
		if n := seen[e.key]; n < len(candidates) && candidates[n].legacy == e.legacy {
			prior = candidates[n]
		}
		seen[e.key]++
		saved := m.Fields[e.key]
		fields := metricFields{Camera: saved.Camera}
		nextInfo := e.info()
		if nextInfo == nil {
			nextInfo = map[string]any{}
		}
		fields.Info, err = splitLabels(nextInfo, prior.info(), saved.Info, metricLabels, versioned)
		if err != nil {
			return nil, nil, err
		}
		if e.legacy {
			e.apply(metricFields{Info: nextInfo})
			if _, ok := nextInfo["name"]; !ok {
				delete(e.content, "desc")
			}
			if _, ok := nextInfo["unit"]; !ok {
				delete(e.content, "unit")
			}
		} else {
			if len(nextInfo) > 0 {
				e.content["info"] = nextInfo
			} else if original, ok := prior.content["info"]; ok && len(prior.info()) == 0 {
				e.content["info"] = original
			} else if e.info() != nil {
				delete(e.content, "info")
			}
			labels, done := sensorFields[e.sensorIndex]
			if !done {
				header := headers[e.sensorIndex]
				if err := checkConnection(e.sensor, header.sensor, true); err != nil {
					return nil, nil, err
				}
				// Old template projections copied their database ID and creation
				// time into the sensor. Retain them in place, never copy them.
				for _, field := range []string{"id", "created_at"} {
					if original, ok := header.sensor[field]; ok {
						e.sensor[field] = original
					} else {
						delete(e.sensor, field)
					}
				}
				labels, err = splitLabels(e.sensor, header.sensor, m.Fields[header.key].Sensor, sensorLabels, versioned)
				if err != nil {
					return nil, nil, err
				}
				sensorFields[e.sensorIndex] = labels
			}
			fields.Sensor = labels
		}
		if !reflect.DeepEqual(fields, saved) {
			if len(candidates) > 1 || counts[e.key] > 1 {
				return nil, nil, apperr.New(apperr.KindConflict, "配置存在重复 Key，无法唯一匹配平台指标："+e.key)
			}
			changed = append(changed, e.key)
			m.Fields[e.key] = fields
		}
	}
	native, err := json.Marshal(doc)
	if err == nil && platform.JsonSemanticallyEqual(previous, native) {
		return original, changed, nil
	}
	return native, changed, err
}
