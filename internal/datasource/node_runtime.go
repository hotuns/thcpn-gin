package datasource

import (
	"context"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"thcpn-gin/internal/apperr"
	platform "thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/observation"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func (h *Handler) NodeRuntime(c *gin.Context) {
	id, ok := parseUUIDParam(c, "device_id")
	if !ok {
		return
	}
	if !h.authorize(c, "device", id, "device.view") {
		return
	}
	nodes, err := device.NewService(h.service.DB).ListGatewayNodesInScope(c.Request.Context(), id, "bound")
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	nodes, err = selectRuntimeNodes(nodes, c.Request.URL.Query()["node_indices"])
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	// Check child-device grants before accessing their source-owned attributes.
	for _, node := range nodes {
		if node.Target.DeviceID != nil && !h.authorize(c, "device", *node.Target.DeviceID, "device.view") {
			return
		}
	}
	result := make([]platform.NodeRuntime, len(nodes))
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	now := time.Now().UTC()
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)
	for i, node := range nodes {
		wg.Add(1)
		go func(i int, node device.GatewayNode) {
			defer wg.Done()
			defer func() {
				if result[i].SampledAt == nil || observation.Phase(ctx) != observation.Formal {
					return
				}
				target, index := id, 0
				if node.Target.DeviceID != nil {
					target = *node.Target.DeviceID
				} else if node.Target.NodeIndex != nil {
					index = *node.Target.NodeIndex
				}
				cutoff, e := (observation.Service{DB: h.service.DB}).DeviceStart(ctx, target, index)
				if e != nil {
					result[i].Error = "观测分界读取失败"
					result[i].SampledAt = nil
					return
				}
				if cutoff != nil {
					for key, ts := range result[i].SampleTimes {
						if ts.Before(*cutoff) {
							delete(result[i].SampleTimes, key)
							if key == "battery" {
								result[i].Battery = nil
							} else if key == "signal" {
								result[i].RSSI = nil
							}
						}
					}
				}
				if cutoff != nil && result[i].SampledAt.Before(*cutoff) {
					result[i].SampledAt = nil
				}
			}()

			result[i].Key = node.Key
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			case <-ctx.Done():
				result[i].Error = "读取超时"
				return
			}
			if node.Target.DeviceID != nil {
				batch, e := h.service.DeviceRuntime(ctx, []uuid.UUID{*node.Target.DeviceID})
				if e != nil || len(batch.Failures) > 0 {
					result[i].Error = "节点状态读取失败"
					return
				}
				for _, item := range batch.Items {
					for key, attr := range item.Attributes {
						if attr.SampledAt.Before(now.Add(-72*time.Hour)) || attr.SampledAt.After(now) {
							continue
						}
						value, e := strconv.ParseFloat(attr.RawValue, 64)
						if e != nil || math.IsNaN(value) || math.IsInf(value, 0) {
							continue
						}
						if key == "battery" {
							result[i].Battery = &value
						}
						if key == "signal" {
							result[i].RSSI = &value
						}
						if key == "battery" || key == "signal" {
							if result[i].SampleTimes == nil {
								result[i].SampleTimes = make(map[string]time.Time, 2)
							}
							result[i].SampleTimes[key] = attr.SampledAt
							if result[i].SampledAt == nil || attr.SampledAt.After(*result[i].SampledAt) {
								ts := attr.SampledAt
								result[i].SampledAt = &ts
							}
						}
					}
				}
				return
			}
			if node.Target.NodeIndex == nil {
				result[i].Error = "节点目标无效"
				return
			}
			module, err := h.service.moduleForDevice(ctx, id)
			if err != nil || module.NodeRuntime == nil {
				result[i].Error = "节点状态读取不可用"
				return
			}
			item, err := module.NodeRuntime.ReadNodeRuntime(ctx, id, *node.Target.NodeIndex, node.Key, now)
			if err != nil {
				result[i].Error = "节点状态读取失败"
				return
			}
			item.HistoryStreamIDs = map[string]uuid.UUID{}
			for _, stream := range node.Streams {
				if stream.Purpose == "status" {
					item.HistoryStreamIDs[stream.Code] = stream.ID
				}
			}
			result[i] = item

		}(i, node)
	}
	wg.Wait()
	c.JSON(http.StatusOK, gin.H{"items": result, "refreshed_at": now})
}

func selectRuntimeNodes(nodes []device.GatewayNode, raw []string) ([]device.GatewayNode, error) {
	if len(raw) == 0 {
		return nodes, nil
	}
	wanted := map[int]bool{}
	for _, part := range strings.Split(strings.Join(raw, ","), ",") {
		n, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil || n < 1 || n > 254 {
			return nil, apperr.New(apperr.KindInvalidArgument, "node_indices 必须是 1–254 的整数序号列表")
		}
		wanted[n] = true
	}
	result := []device.GatewayNode{}
	for _, node := range nodes {
		if node.IsCurrent() && node.Target.Kind == "gateway_node" && node.Target.NodeIndex != nil && wanted[*node.Target.NodeIndex] {
			result = append(result, node)
			delete(wanted, *node.Target.NodeIndex)
		}
	}
	if len(wanted) > 0 {
		return nil, apperr.New(apperr.KindInvalidArgument, "请求的节点不在本网关的当前节点列表，请刷新后重试")
	}
	return result, nil
}
