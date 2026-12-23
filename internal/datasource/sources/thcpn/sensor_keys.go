package thcpn

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/standardmetric"
)

func validateKey(key string) error {
	if key == "" || strings.TrimSpace(key) != key {
		return apperr.New(apperr.KindInvalidArgument, "THCPN 指标 Key 不能为空或带首尾空格")
	}
	if len(key) > 8 {
		return apperr.New(apperr.KindInvalidArgument, fmt.Sprintf("THCPN 指标 Key 最多 8 字节，当前为 %d 字节，请缩短后再保存", len(key)))
	}
	return nil
}

func ValidateTemplate(config, params map[string]any, keys map[string]bool) error {
	for key := range keys {
		if err := validateKey(key); err != nil {
			return err
		}
	}
	if err := compileCommand(config, params); err != nil {
		return err
	}
	if err := checkTemplateKeys(params, keys); err != nil {
		return err
	}
	if raw := config["params"]; raw != nil {
		if err := checkTemplateKeys(raw, keys); err != nil {
			return err
		}
	}
	return nil
}

type firmwareField struct {
	Key          string          `json:"key"`
	StandardCode json.RawMessage `json:"standard_code"`
	Info         struct {
		StandardCode json.RawMessage `json:"standard_code"`
	} `json:"info"`
}

func (f firmwareField) validateNative() error {
	if len(f.StandardCode) > 0 || len(f.Info.StandardCode) > 0 {
		return apperr.New(apperr.KindInvalidArgument, "请在平台指标中设置标准编码，不能写入 THCPN 采集配置")
	}
	return nil
}

func checkTemplateKeys(raw any, keys map[string]bool) error {
	var params struct {
		Contents []firmwareField `json:"contents"`
	}
	if json.Unmarshal(platform.MustJSON(raw), &params) != nil {
		return apperr.New(apperr.KindInvalidArgument, "传感器模板参数格式无效")
	}
	seen := map[string]bool{}
	for _, item := range params.Contents {
		if err := validateKey(item.Key); err != nil {
			return err
		}
		if err := item.validateNative(); err != nil {
			return err
		}
		if seen[item.Key] || !keys[item.Key] {
			return apperr.New(apperr.KindInvalidArgument, "模板命令与指标定义的 Key 不一致或重复")
		}
		seen[item.Key] = true
	}
	if len(seen) != len(keys) {
		return apperr.New(apperr.KindInvalidArgument, "模板指标与协议中的 Key 数量不一致")
	}
	return nil
}

// Check the actual firmware payload, including advanced JSON and legacy dictionary configs.
// Legacy reads and synchronizations deliberately bypass write-time restrictions.
func sensorKeys(raw json.RawMessage) (map[string]int, error) {
	keys := map[string]int{}
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return keys, nil
	}
	if raw[0] == '{' {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw, &fields); err != nil {
			return nil, err
		}
		for k := range fields {
			keys[k]++
		}
		return keys, nil
	}
	var items []struct {
		Params struct {
			Contents []firmwareField `json:"contents"`
		} `json:"params"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	for _, s := range items {
		for _, item := range s.Params.Contents {
			if err := item.validateNative(); err != nil {
				return nil, err
			}
			keys[item.Key]++
		}
	}
	return keys, nil
}

func validateSensorChange(previous, raw json.RawMessage, defaults []standardmetric.Default) error {
	keys, err := sensorKeys(raw)
	if apperr.KindOf(err) == apperr.KindInvalidArgument {
		return err
	}
	if err != nil {
		return apperr.New(apperr.KindInvalidArgument, "THCPN 传感器配置格式无效，请检查各指标 Key")
	}
	old, _ := sensorKeys(previous)
	// Never modify a legacy key just to edit another field. Only an existing
	// occurrence in the same data format can retain an overlength wire key.
	sameFormat := bytes.HasPrefix(bytes.TrimSpace(previous), []byte("{")) == bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{"))
	for key, n := range keys {
		if sameFormat && len(key) > 8 && old[key] >= n {
			continue
		}
		if err := validateKey(key); err != nil {
			return err
		}
		if n > 1 && old[key] < n {
			return apperr.New(apperr.KindInvalidArgument, "同一设备的上报 Key 重复："+key)
		}
	}
	seen := map[string]bool{}
	for _, d := range defaults {
		if keys[d.Key] != 1 || seen[d.Key] {
			return apperr.New(apperr.KindInvalidArgument, "观测资料必须对应唯一的上报 Key，请重新核对")
		}
		seen[d.Key] = true
		if err := d.Validate(); err != nil {
			return err
		}
	}
	return nil
}

func applyDefaults(ctx context.Context, tx pgx.Tx, streams []platform.SyncedDataStream, defaults []standardmetric.Default) error {
	if len(defaults) == 0 {
		return nil
	}
	index := map[string]uuid.UUID{}
	for _, s := range streams {
		if s.Type == "telemetry" {
			index[s.Code] = s.ID
		}
	}
	for _, d := range defaults {
		id, ok := index[d.Key]
		if !ok {
			return apperr.New(apperr.KindConflict, "未找到对应的数据流，请核对上报 Key")
		}
		if err := standardmetric.Inherit(ctx, tx, id, d.Details); err != nil {
			return err
		}
	}
	return nil
}

// Reapply only a pending request whose exact source and submitted config match the recovered version.
func recoverDefaults(ctx context.Context, tx pgx.Tx, source, device uuid.UUID, c thcpnExternalConfig, streams []platform.SyncedDataStream) error {
	var raw []byte
	err := tx.QueryRow(ctx, `SELECT request->'observations' FROM source_operations WHERE device_id=$1 AND data_source_id=$2
 AND kind='config_update' AND status IN ('partial','unknown','running') AND request ? 'observations'
 AND request->'data'=$3::jsonb AND request->'image'=$4::jsonb AND request->'control'=$5::jsonb
 AND (request->>'expected_config_id')::bigint<$6 ORDER BY created_at DESC LIMIT 1`, device, source, c.Data, c.Image, c.Control, c.ID).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var defaults []standardmetric.Default
	if err := json.Unmarshal(raw, &defaults); err != nil {
		return err
	}
	return applyDefaults(ctx, tx, streams, defaults)
}
