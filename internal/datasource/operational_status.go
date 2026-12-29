package datasource

import (
	"context"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/observation"
	"time"
)

func (s *Service) OperationalStatus(ctx context.Context, id uuid.UUID, index int) (platform.OperationalStatus, error) {
	result := platform.OperationalStatus{Connection: "unknown"}
	module, err := s.moduleForDevice(ctx, id)
	if err != nil {
		return result, err
	}
	cutoff, err := (observation.Service{DB: s.DB}).DeviceStart(ctx, id, index)
	if err != nil {
		return result, err
	}
	if index > 0 {
		if module.NodeRuntime == nil {
			return result, unsupportedCapability()
		}
		nodes, err := device.NewService(s.DB).ListGatewayNodesInScope(ctx, id, "bound")
		if err != nil {
			return result, err
		}
		for _, n := range nodes {
			if n.Target.NodeIndex == nil || *n.Target.NodeIndex != index {
				continue
			}
			v, err := module.NodeRuntime.ReadNodeRuntime(ctx, id, index, n.Key, time.Now().UTC())
			if err != nil {
				return result, err
			}
			if v.SampledAt != nil && (cutoff == nil || !v.SampledAt.Before(*cutoff)) {
				result.SampledAt = v.SampledAt
				result.Battery = v.Battery
				result.RSSI = v.RSSI
				result.SNR = v.SNR
				result.SDCardRate = v.SDCardRate
			}
			return result, nil
		}
		return result, apperr.New(apperr.KindInvalidArgument, "请选择本网关当前节点列表中的序号")
	}
	if module.Status != nil {
		return module.Status.ReadOperationalStatus(ctx, id, cutoff)
	}
	if module.Runtime == nil {
		return result, unsupportedCapability()
	}
	batch, err := module.Runtime.ReadDeviceRuntime(ctx, []uuid.UUID{id})
	if err != nil {
		return result, err
	}
	if len(batch.Failures) > 0 {
		return result, apperr.New(apperr.KindDataSource, "设备状态读取失败")
	}
	for _, item := range batch.Items {
		if item.DeviceID != id {
			continue
		}
		for k, a := range item.Attributes {
			if cutoff != nil && a.SampledAt.Before(*cutoff) {
				continue
			}
			v := platform.StatusNumber(a.RawValue)
			if v == nil {
				continue
			}
			switch k {
			case "battery":
				result.Battery = v
			case "signal":
				result.Signal = v
			default:
				continue
			}
			if result.SampledAt == nil || a.SampledAt.After(*result.SampledAt) {
				ts := a.SampledAt
				result.SampledAt = &ts
			}
		}
	}
	return result, nil
}
func (s *Service) StatusHistory(ctx context.Context, id uuid.UUID, metric string, start, end time.Time) ([]platform.TelemetryPoint, error) {
	if metric != "battery" && metric != "signal" {
		return nil, apperr.New(apperr.KindInvalidArgument, "状态项目仅支持 battery 或 signal")
	}
	module, err := s.moduleForDevice(ctx, id)
	if err != nil {
		return nil, err
	}
	if module.History == nil {
		return nil, unsupportedCapability()
	}
	start, end, ok, err := (observation.Service{DB: s.DB}).DeviceWindow(ctx, id, 0, start, end)
	if err != nil || !ok {
		return nil, err
	}
	return module.History.ReadStatusHistory(ctx, id, metric, start, end)
}
