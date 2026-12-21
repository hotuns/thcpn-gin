package assistant

import (
	"context"
	"github.com/google/uuid"
	"slices"
	"time"
)

type Draft struct {
	System  string      `json:"system"`
	Devices []uuid.UUID `json:"devices"`
	Nodes   []string    `json:"nodes,omitempty"`
	Names   []string    `json:"names"`
	Start   time.Time   `json:"start"`
	End     time.Time   `json:"end"`
	Images  bool        `json:"images"`
}

func (x *session) draft(ctx context.Context, a args) any {
	start, end, ok := x.period(a.Start, a.End)
	if !ok || len(a.Devices) < 1 || len(a.Devices) > 20 {
		return "请指定有效时间和1至20台设备"
	}
	draft := Draft{Start: start, End: end, Images: a.Images}
	for _, n := range a.Devices {
		if n < 1 || n > len(x.catalog) {
			return "先查询设备"
		}
		d := x.catalog[n-1]
		if !x.allowed(ctx, d.ID, "device.view") || !x.allowed(ctx, d.ID, "telemetry.export") {
			return "没有导出权限"
		}
		if slices.Contains(draft.Devices, d.ID) {
			continue
		}
		draft.Devices = append(draft.Devices, d.ID)
		draft.Names = append(draft.Names, d.Name)
		switch d.DeviceType {
		case "standalone":
			draft.System = "standard"
			if len(a.Nodes) > 0 {
				return "标准站没有节点"
			}
		case "gateway", "carbon_sink":
			if len(a.Devices) != 1 {
				return "网关或碳汇每次仅能导出一台"
			}
			draft.System = "group"
			if d.DeviceType == "carbon_sink" {
				draft.System = "carbon"
			}
			if a.Images && (draft.System == "carbon" || d.SourceFamily == "lorawan_v2") {
				return "此设备不支持图片导出"
			}
			if !x.loadTargets(ctx, n) {
				return "无法查询节点"
			}
			for i, t := range x.targets {
				if t.device != n || len(a.Nodes) > 0 && !slices.Contains(a.Nodes, i+1) {
					continue
				}
				if !x.allowed(ctx, t.id, "telemetry.export") {
					return "请核对所选节点的导出权限"
				}
				draft.Nodes = append(draft.Nodes, t.key)
			}
			if len(draft.Nodes) == 0 || len(a.Nodes) > 0 && len(a.Nodes) != len(draft.Nodes) {
				return "没有匹配这些节点，请重新核对"
			}
		default:
			return "该设备暂不支持导出"
		}
		if a.Images && !x.allowed(ctx, d.ID, "media.archive_view") {
			return "没有图片权限"
		}
	}
	x.answer.Export = &draft
	return obj{"draft_only": true, "requires_confirmation": true, "scope": "所选设备或节点全部采集指标，碳汇为全部地块通量与原始采样", "devices": draft.Names, "node_count": len(draft.Nodes), "start": start, "end": end, "images": a.Images}
}
