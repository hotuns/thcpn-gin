package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"slices"
	"strings"
	"thcpn-gin/internal/datastream"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/devicescope"
	"time"
)

type obj = map[string]any

func tool(name, desc string, properties obj, required ...string) obj {
	schema := obj{"type": "object", "properties": properties, "additionalProperties": false}
	if len(required) > 0 {
		schema["required"] = required
	}
	return obj{"type": "function", "function": obj{"name": name, "description": desc, "parameters": schema}}
}

var str = obj{"type": "string"}
var ids = obj{"type": "array", "items": obj{"type": "integer", "minimum": 1}}
var tools = []obj{
	tool("search", "查当前组织可见设备，按名称片段或资产编号搜索，空关键词列出前20台。", obj{"keyword": str}),
	tool("catalog", "取一个设备的指标和节点。device 是 search 返回的数字。可选 keyword 筛选指标或节点；current=true 只查当前页面已选指标或节点。", obj{"device": obj{"type": "integer"}, "keyword": str, "current": obj{"type": "boolean"}}, "device"),
	tool("observe", "按 catalog 返回的 metric 数字取数据、统计、质量和趋势；最多6条序列。时间 RFC3339，碳汇需 field 地块 A/B/C/D。", obj{"metrics": ids, "start": str, "end": str, "field": str}, "metrics"),
	tool("status", "组织总览：上报、延迟、未知、预警总数及需关注的设备，非实时连接状态。", obj{}),
	tool("prepare_export", "准备导出草稿。devices 用 search 的编号；组网或碳汇仅一台，nodes 用 catalog 的 node 数字，不传代表所有可见节点。默认仅数据，可选 images。最终需用户在导出页确认。", obj{"devices": ids, "nodes": ids, "start": str, "end": str, "images": obj{"type": "boolean"}}, "devices"),
	tool("help", "平台功能操作指引", obj{"topic": obj{"type": "string", "enum": []string{"devices", "compare", "exports", "datasets", "alerts", "processing", "atlas"}}}, "topic"),
}

type args struct {
	Keyword, Topic, Start, End, Field string
	Current, Images                   bool
	Device                            int
	Metrics, Devices, Nodes           []int
}

func (x *session) execute(ctx context.Context, c call) any {
	var a args
	dec := json.NewDecoder(strings.NewReader(c.Function.Arguments))
	dec.DisallowUnknownFields()
	if dec.Decode(&a) != nil {
		return "参数不正确"
	}
	switch c.Function.Name {
	case "search":
		return x.search(ctx, a.Keyword, false)
	case "catalog":
		return x.directory(ctx, a)
	case "observe":
		return x.observe(ctx, a)
	case "prepare_export":
		return x.draft(ctx, a)
	case "help":
		return x.help(a.Topic)
	case "status":
		if x.answer.Overview == nil {
			o, err := x.Dashboard.Overview(ctx, x.user, x.org, 7)
			if err != nil {
				return "总览暂时不可用"
			}
			x.answer.Overview = &Status{Devices: o.Devices, ActiveAlerts: o.ActiveAlerts, Attention: o.Attention[:min(20, len(o.Attention))]}
		}
		items := []obj{}
		for _, it := range x.answer.Overview.Attention {
			row := obj{"name": it.Name, "kind": it.Kind}
			if it.Kind == "delayed" {
				row["last"] = it.LastObservedAt
			}
			items = append(items, row)
		}
		return obj{"devices": x.answer.Overview.Devices, "active_alerts": x.answer.Overview.ActiveAlerts, "first_20": items}
	}
	return "不支持此操作"
}
func (x *session) help(topic string) any {
	guides := map[string][3]string{
		"devices":    {"设备", "/devices", "按名称或资产编号搜索，打开设备详情 → 数据；组网站先选择节点，再选指标和时间范围查询。"},
		"compare":    {"数据对比", "/data-compare", "添加对比项，分别选择设备、指标和时间，点击应用并查询。"},
		"exports":    {"数据导出", "/exports/new", "选择导出类型、设备或节点、时间和内容，确认创建后在数据导出列表下载。图片与数据的范围限制可能不同。"},
		"datasets":   {"数据集", "/datasets", "将常用观测指标组合为数据集，再按时间查询或导出。"},
		"alerts":     {"预警中心", "/alerts", "在预警中心查看事件和规则。可从设备详情的创建预警入口设置规则。"},
		"processing": {"数据处理", "/processing", "创建处理任务，选择算法、设备和适用的影像通道，试算预览后再创建。"},
		"atlas":      {"一张图", "/atlas", "打开已有大屏，或在拥有编辑权限时选择模板并配置设备和指标。"},
	}
	g, ok := guides[topic]
	if !ok {
		return "请选择具体平台功能"
	}
	x.answer.Links = append(x.answer.Links, Link{g[0], g[1]})
	return g[2]
}
func (x *session) period(start, end string) (time.Time, time.Time, bool) {
	if start == "" && end == "" {
		start, end = x.input.Start, x.input.End
	}
	if start == "" && end == "" {
		return x.now.Add(-24 * time.Hour), x.now, true
	}
	a, e := time.Parse(time.RFC3339, start)
	b, f := time.Parse(time.RFC3339, end)
	return a, b, e == nil && f == nil && a.Before(b)
}
func (x *session) allowed(ctx context.Context, id uuid.UUID, action string) bool {
	placement, e := devicescope.Resolve(ctx, sqlc.New(x.DB), id)
	return e == nil && placement.WorkspaceID == x.org && x.can(ctx, x.user.UserID, id, "device", action)
}
func (x *session) search(ctx context.Context, keyword string, current bool) any {
	if !x.loaded {
		var e error
		if x.user.IsDemo {
			x.catalog, e = x.Devices.ListDemoShowcase(ctx, x.user.UserID, nil, nil)
		} else {
			x.catalog, e = x.Devices.List(ctx, device.ListInput{WorkspaceID: x.org})
		}
		if e != nil {
			return "设备目录暂不可用"
		}
		x.loaded = true
	}
	list := []obj{}
	for i, d := range x.catalog {
		if current && d.ID != x.input.DeviceID || !strings.Contains(strings.ToLower(d.Name+" "+d.AssetNo), strings.ToLower(strings.TrimSpace(keyword))) {
			continue
		}
		if !x.allowed(ctx, d.ID, "device.view") {
			continue
		}
		list = append(list, obj{"device": i + 1, "name": d.Name, "asset": d.AssetNo, "type": d.DeviceType})
		if len(list) == 20 {
			break
		}
	}
	return list
}

// Resolve page selections against fresh, authorized catalog entries. Raw platform
// identifiers never enter the model conversation.
func (x *session) comparison(ctx context.Context) []obj {
	rows := []obj{}
	for _, item := range x.input.Comparison {
		start, end, valid := x.period(item.Start, item.End)
		if !valid {
			continue
		}
		if !x.loaded {
			x.search(ctx, "", true)
		}
		for index, d := range x.catalog {
			if d.ID != item.DeviceID || !x.loadTargets(ctx, index+1) {
				continue
			}
			for i, m := range x.metrics {
				t := x.targets[m.target-1]
				if t.device != index+1 || m.stream.ID != item.StreamID || item.StreamID == uuid.Nil {
					continue
				}
				rows = append(rows, obj{"device": index + 1, "name": d.Name, "node_name": t.name, "metric": i + 1, "indicator": m.stream.Name, "unit": m.stream.Unit, "start": start, "end": end})
			}
		}
	}
	return rows
}

type target struct {
	device    int
	key, name string
	id        uuid.UUID
	carbon    int
	streams   []datastream.DataStream
}
type metric struct {
	target int
	stream datastream.DataStream
}

func (x *session) loadTargets(ctx context.Context, n int) bool {
	if n < 1 || n > len(x.catalog) {
		return false
	}
	d := x.catalog[n-1]
	if !x.allowed(ctx, d.ID, "device.view") {
		return false
	}
	for _, t := range x.targets {
		if t.device == n {
			return true
		}
	}
	var targets []target
	switch d.DeviceType {
	case "gateway":
		nodes, err := x.Devices.ListGatewayNodesInScope(ctx, d.ID, "bound")
		if err != nil {
			return false
		}
		for _, node := range nodes {
			id := d.ID
			if child := node.Target.DeviceID; child != nil {
				id = *child
				if !x.allowed(ctx, id, "device.view") {
					continue
				}
			}
			label := node.Name
			if i := node.Target.NodeIndex; i != nil {
				label += fmt.Sprintf("（序号 %d）", *i)
			}
			targets = append(targets, target{device: n, key: node.Key, name: label, id: id, streams: node.Streams})
		}
	case "carbon_sink":
		overview, err := x.Sources.Carbon.CarbonOverview(ctx, d.ID)
		if err != nil {
			return false
		}
		for i := 1; i <= overview.NodesCount; i++ {
			t := target{device: n, id: d.ID, carbon: i, key: fmt.Sprint(i), name: fmt.Sprintf("节点 %d", i)}
			for _, code := range []string{"NEE", "ER", "GPP"} {
				t.streams = append(t.streams, datastream.DataStream{Name: code, Code: code, Purpose: "measurement", Type: "telemetry", Status: "active"})
			}
			targets = append(targets, t)
		}
	case "standalone":
		streams, err := x.Streams.ListByDevice(ctx, d.ID)
		if err != nil {
			return false
		}
		targets = append(targets, target{device: n, id: d.ID, streams: streams})
	default:
		return false
	}
	for _, t := range targets {
		x.targets = append(x.targets, t)
		for _, s := range t.streams {
			if s.Type == "telemetry" && s.Status == "active" && s.Purpose == "measurement" && (t.carbon > 0 || s.DeviceID == t.id) {
				x.metrics = append(x.metrics, metric{len(x.targets), s})
			}
		}
	}
	return true
}
func (x *session) directory(ctx context.Context, a args) any {
	if !x.loadTargets(ctx, a.Device) {
		return "未匹配可读设备或该类型不支持采集指标"
	}
	rows := []obj{}
	keyword := strings.ToLower(a.Keyword)
	count := 0
	for i, t := range x.targets {
		if t.device != a.Device || a.Current && x.input.Node != "" && t.key != x.input.Node {
			continue
		}
		items := []obj{}
		match := strings.Contains(strings.ToLower(t.name), keyword)
		for j, m := range x.metrics {
			if m.target != i+1 {
				continue
			}
			s := m.stream
			if !match && !strings.Contains(strings.ToLower(s.Name+" "+s.Code), keyword) {
				continue
			}
			if a.Current && len(x.input.Metrics) > 0 && !slices.Contains(x.input.Metrics, s.ID) {
				continue
			}
			items = append(items, obj{"metric": j + 1, "name": s.Name, "unit": s.Unit})
			count++
			if count >= 75 {
				break
			}
		}
		if len(items) > 0 || match && len(t.streams) == 0 {
			rows = append(rows, obj{"node": i + 1, "name": t.name, "metrics": items})
		}
		if count >= 75 || len(rows) >= 50 {
			return obj{"items": rows, "truncated": true, "hint": "用 keyword 缩小范围"}
		}
	}
	return rows
}
