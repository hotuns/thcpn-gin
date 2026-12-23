package lorawanv2

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"

	"github.com/google/uuid"
)

type WorkspaceSensorConfig struct {
	Version  int64                     `json:"version"`
	NodeSN   string                    `json:"node_sn"`
	WaitTime int                       `json:"wait_time"`
	Content  []any                     `json:"content"`
	Metrics  []loraWANV2MetricSemantic `json:"metrics"`
}

type WorkspaceSensorConfigUpdate struct {
	ExpectedVersion *int64 `json:"expected_version"`
	NodeSN          string `json:"node_sn"`
	Mode            string `json:"mode"`
	WaitTime        *int   `json:"wait_time"`
	Content         []any  `json:"content"`
	Metrics         []any  `json:"metrics"`
}

func (s *Service) workspaceSensorNode(ctx context.Context, deviceID uuid.UUID, index int) (LoRaWANV2GatewayRef, string, error) {
	if index < 1 || index > 254 {
		return LoRaWANV2GatewayRef{}, "", apperr.New(apperr.KindInvalidArgument, "节点序号必须在 1–254 之间")
	}
	ref, err := s.LoRaWANV2GatewayForDevice(ctx, deviceID)
	if err != nil {
		return ref, "", err
	}
	source, err := s.loadLoRaWANV2DataSource(ctx, ref.DataSourceID)
	if err != nil {
		return ref, "", err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return ref, "", err
	}
	nodes, err := readPhysicalNodes(ctx, client, ref.GatewaySN)
	if err != nil {
		return ref, "", err
	}
	for _, node := range nodes.Data {
		if *node.NodeIndex == index {
			return ref, node.SN, nil
		}
	}
	return ref, "", apperr.New(apperr.KindNotFound, "该序号当前没有绑定节点")
}

func (s *Service) GetWorkspaceSensorConfig(ctx context.Context, deviceID uuid.UUID, index int) (WorkspaceSensorConfig, error) {
	ref, sn, err := s.workspaceSensorNode(ctx, deviceID, index)
	result := WorkspaceSensorConfig{NodeSN: sn, Content: []any{}, Metrics: []loraWANV2MetricSemantic{}}
	if err != nil {
		return result, err
	}
	path := "/device/" + url.PathEscape(ref.GatewaySN) + "/node/" + strconv.Itoa(index) + "/sensor_config"
	current, payload, err := s.latestNativeSensorConfig(ctx, ref.DataSourceID, path)
	if err != nil || current == nil {
		return result, err
	}
	result.Version, result.WaitTime, result.Content = current.ID, current.WaitTime, current.Content
	payload, err = s.describeLoRaWANV2NodeConfig(ctx, deviceID, index, payload)
	if err != nil {
		return result, err
	}
	var semantic struct {
		Metrics []loraWANV2MetricSemantic `json:"metrics"`
	}
	if err := json.Unmarshal(payload, &semantic); err != nil {
		return result, apperr.Wrap(apperr.KindDataSource, "读取节点指标配置失败", err)
	}
	if semantic.Metrics != nil {
		result.Metrics = semantic.Metrics
		for i := range result.Metrics {
			result.Metrics[i].StandardCode = ""
		}
	}
	return result, nil
}

func (s *Service) UpdateWorkspaceSensorConfig(ctx context.Context, deviceID, actorID uuid.UUID, index int, input WorkspaceSensorConfigUpdate) (ConfigResult, error) {
	if input.ExpectedVersion == nil || *input.ExpectedVersion < 0 || input.NodeSN == "" || input.Metrics == nil {
		return ConfigResult{}, apperr.New(apperr.KindInvalidArgument, "请提供当前节点、配置版本和指标")
	}
	// The workspace editor only controls labels, ranges and native protocol data.
	// Standard assignments on the streams themselves survive snapshot replacement.
	for _, raw := range input.Metrics {
		if metric, ok := raw.(map[string]any); ok {
			if _, present := metric["standard_code"]; present {
				return ConfigResult{}, apperr.New(apperr.KindInvalidArgument, "标准指标关联仅由平台管理员维护")
			}
		}
	}
	body := map[string]any{"mode": input.Mode, "metrics": input.Metrics}
	switch input.Mode {
	case "metrics":
		if input.Content != nil || input.WaitTime != nil {
			return ConfigResult{}, apperr.New(apperr.KindInvalidArgument, "仅修改指标时不能提交原生配置")
		}
	case "advanced":
		if input.WaitTime == nil || input.Content == nil {
			return ConfigResult{}, apperr.New(apperr.KindInvalidArgument, "请提供协议配置和等待时间")
		}
		body["content"], body["wait_time"] = input.Content, *input.WaitTime
	default:
		return ConfigResult{}, apperr.New(apperr.KindInvalidArgument, "不支持的节点传感器配置方式")
	}
	_, sn, err := s.workspaceSensorNode(ctx, deviceID, index)
	if err != nil {
		return ConfigResult{}, err
	}
	if sn != input.NodeSN {
		return ConfigResult{}, apperr.New(apperr.KindConflict, "该序号的绑定节点已更换，请重新读取后核对")
	}
	return s.ConfigureDevice(ctx, ConfigRequest{DeviceID: deviceID, ActorID: actorID, NodeIndex: index, Kind: "sensor", Method: http.MethodPost, Body: body, ExpectedConfigID: input.ExpectedVersion})
}

// ValidateNodeTimeSchedule validates the LoRaWAN V2 daily schedule "<minutes> <hours>",
// where each field is "*" or comma-separated integers within 0..59 and 0..23.
func ValidateNodeTimeSchedule(content string) (string, error) {
	fields := strings.Fields(strings.TrimSpace(content))
	if len(fields) != 2 {
		return "", apperr.New(apperr.KindInvalidArgument, "采集时间格式应为“分钟 小时”，例如 0,30 * 或 10 8,12,18")
	}
	validateField := func(raw string, max int, label string) (string, error) {
		if raw == "*" {
			return "*", nil
		}
		parts := strings.Split(raw, ",")
		seen := make(map[int]bool, len(parts))
		out := make([]string, 0, len(parts))
		for _, part := range parts {
			part = strings.TrimSpace(part)
			if part == "" || len(part) > 2 {
				return "", apperr.New(apperr.KindInvalidArgument, label+"格式无效")
			}
			v, err := strconv.Atoi(part)
			if err != nil || v < 0 || v > max {
				return "", apperr.New(apperr.KindInvalidArgument, label+"必须在 0 到 "+strconv.Itoa(max)+" 之间")
			}
			if !seen[v] {
				seen[v] = true
				out = append(out, strconv.Itoa(v))
			}
		}
		if len(out) == 0 {
			return "", apperr.New(apperr.KindInvalidArgument, label+"不能为空")
		}
		return strings.Join(out, ","), nil
	}
	minutes, err := validateField(fields[0], 59, "分钟")
	if err != nil {
		return "", err
	}
	hours, err := validateField(fields[1], 23, "小时")
	if err != nil {
		return "", err
	}
	return minutes + " " + hours, nil
}

func (s *Service) UpdateWorkspaceNodeTimeConfig(ctx context.Context, deviceID, actorID uuid.UUID, index int, content string) (ConfigResult, error) {
	normalized, err := ValidateNodeTimeSchedule(content)
	if err != nil {
		return ConfigResult{}, err
	}
	if _, _, err := s.workspaceSensorNode(ctx, deviceID, index); err != nil {
		return ConfigResult{}, err
	}
	return s.ConfigureDevice(ctx, ConfigRequest{
		DeviceID:  deviceID,
		ActorID:   actorID,
		NodeIndex: index,
		Kind:      "time",
		Method:    http.MethodPost,
		Body:      map[string]any{"content": normalized},
	})
}
