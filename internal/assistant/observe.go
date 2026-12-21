package assistant

import (
	"context"
	"fmt"
	"github.com/google/uuid"
	"math"
	"sort"
	"strings"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/telemetry"
	"time"
)

type Observation struct {
	DeviceID uuid.UUID        `json:"device_id"`
	Node     string           `json:"node,omitempty"`
	Field    string           `json:"field,omitempty"`
	Start    time.Time        `json:"start"`
	End      time.Time        `json:"end"`
	Curve    telemetry.Series `json:"curve"`
	Stats    Stats            `json:"stats"`
}
type Stats struct {
	Count          int       `json:"count"`
	Min            float64   `json:"min"`
	Max            float64   `json:"max"`
	Mean           float64   `json:"mean"`
	Latest         float64   `json:"latest"`
	First          float64   `json:"first"`
	From           time.Time `json:"from"`
	To             time.Time `json:"to"`
	LongestZeroRun int       `json:"longest_zero_run"`
	MaxGapSeconds  int64     `json:"max_gap_seconds"`
	Partial        bool      `json:"partial"`
}

func summarize(series telemetry.Series) (Stats, []telemetry.Point) {
	pts := series.Points[:0]
	for _, p := range series.Points {
		if !math.IsNaN(p.Value) && !math.IsInf(p.Value, 0) {
			pts = append(pts, p)
		}
	}
	if len(pts) == 0 {
		return Stats{}, nil
	}
	sort.SliceStable(pts, func(i, j int) bool { return pts[i].Timestamp.Before(pts[j].Timestamp) })
	s := Stats{Count: len(pts), Min: pts[0].Value, Max: pts[0].Value, First: pts[0].Value, From: pts[0].Timestamp, Partial: !series.Complete || series.Sampled || series.SourceCount > len(pts) || len(series.Warnings) > 0 || len(pts) < len(series.Points)}
	zeros := 0
	for i, p := range pts {
		if i > 0 {
			s.MaxGapSeconds = max(s.MaxGapSeconds, int64(p.Timestamp.Sub(s.To).Seconds()))
		}
		s.To = p.Timestamp
		s.Latest = p.Value
		s.Min = min(s.Min, p.Value)
		s.Max = max(s.Max, p.Value)
		s.Mean += (p.Value - s.Mean) / float64(i+1)
		if p.Value == 0 {
			zeros++
			s.LongestZeroRun = max(s.LongestZeroRun, zeros)
		} else {
			zeros = 0
		}
	}
	// Decimate only the browser preview, never the statistics.
	if len(pts) <= 240 {
		return s, pts
	}
	preview := make([]telemetry.Point, 240)
	for i := range preview {
		preview[i] = pts[i*(len(pts)-1)/(len(preview)-1)]
	}
	return s, preview
}
func (x *session) observe(ctx context.Context, a args) any {
	start, end, ok := x.period(a.Start, a.End)
	if !ok {
		return "请提供有效起止时间"
	}
	if len(a.Metrics) == 0 || x.reads+len(a.Metrics) > 6 {
		return "每次提问最多查询6条指标序列，请缩小范围"
	}
	out := []any{}
	for _, ref := range a.Metrics {
		if ref < 1 || ref > len(x.metrics) {
			out = append(out, "请先用 catalog 获取有效 metric")
			continue
		}
		m := x.metrics[ref-1]
		t := x.targets[m.target-1]
		d := x.catalog[t.device-1]
		stream := m.stream
		if !x.allowed(ctx, t.id, "telemetry.view_history") || !x.allowed(ctx, d.ID, "device.view") {
			out = append(out, "没有查看历史数据的权限")
			continue
		}
		x.reads++
		o := Observation{DeviceID: d.ID, Node: t.key, Start: start, End: end}
		if t.carbon == 0 {
			result, err := x.Data.Query(ctx, telemetry.QueryInput{DeviceID: &t.id, DataStreamID: &stream.ID, StartTime: start, EndTime: end, Adaptive: true, TargetPoints: 0})
			if err != nil {
				out = append(out, readError(err))
				continue
			}
			if len(result.Series) != 1 || result.Series[0].Error != "" {
				out = append(out, "指标查询失败")
				continue
			}
			o.Curve = result.Series[0]
		} else {
			field := strings.ToUpper(a.Field)
			if field == "" && d.ID == x.input.DeviceID {
				field = x.input.Field
			}
			if len(field) != 1 || !strings.Contains("ABCD", field) {
				out = append(out, "请选择一个碳汇地块 A/B/C/D")
				continue
			}
			if _, err := telemetry.ResultLimits(ctx, x.Limits, start, end, nil); err != nil {
				out = append(out, readError(err))
				continue
			}
			flux, err := x.Sources.Carbon.CarbonFlux(ctx, d.ID, t.carbon, field, start, end)
			if err != nil {
				out = append(out, readError(err))
				continue
			}
			o.Field = field
			o.Curve = telemetry.Series{DataStreamID: uuid.New(), Code: stream.Code, Complete: true}
			for _, p := range flux.Points {
				v := map[string]*float64{"NEE": p.NEE, "ER": p.ER, "GPP": p.GPP}[stream.Code]
				if v != nil {
					o.Curve.Points = append(o.Curve.Points, telemetry.Point{Timestamp: p.PeriodAt, Value: *v})
				} else {
					o.Curve.Complete = false
				}
			}
			o.Curve.SourceCount = len(o.Curve.Points)
		}
		label := d.Name
		if t.name != "" {
			label += " · " + t.name
		}
		if o.Field != "" {
			label += " · " + o.Field
		}
		label += " · " + stream.Name
		o.Curve.Name = label
		o.Stats, o.Curve.Points = summarize(o.Curve)
		if o.Stats.Count == 0 {
			out = append(out, obj{"name": label, "message": "所选范围没有可用数据"})
			continue
		}
		o.Curve.ReturnedCount = len(o.Curve.Points)
		o.Curve.Sampled = o.Curve.Sampled || o.Stats.Count > o.Curve.ReturnedCount
		o.Curve.Warnings = nil
		x.answer.Series = append(x.answer.Series, o)
		out = append(out, obj{"name": label, "range": []time.Time{start, end}, "unit": stream.Unit, "statistics": o.Stats})
	}
	return out
}
func readError(err error) string {
	details := apperr.DetailsOf(err)
	if v, ok := details["maximum"]; ok {
		return fmt.Sprintf("超过查询限制 %v，最大 %v %v", details["field"], v, details["unit"])
	}
	if apperr.KindOf(err) == apperr.KindPermissionDenied {
		return "无权读取此时间段，请核对组织套餐和历史访问权限"
	}
	return "暂时无法读取指标，请缩小范围或稍后再试"
}
