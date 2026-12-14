package export

import (
	"context"
	"errors"
	"fmt"
	"net"
	"time"

	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/computedstream"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/telemetry"
)

// Never copy driver errors, SQL or signed URLs into a customer-facing archive.
func safeReadReason(err error) string {
	var timeout net.Error

	switch {
	case errors.Is(err, errExportPointLimit):
		return apperr.MessageOf(err)
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &timeout) && timeout.Timeout():
		return "数据源读取超时"
	case apperr.KindOf(err) == apperr.KindNotFound:
		if apperr.MessageOf(err) == "active data stream binding not found" {
			return "未配置有效的数据源绑定"
		}
		return "未找到数据源或文件"
	case apperr.KindOf(err) == apperr.KindInvalidArgument:
		return "数据源查询参数或绑定配置无效"
	case apperr.KindOf(err) == apperr.KindPermissionDenied:
		return "无权读取数据源"
	case apperr.KindOf(err) == apperr.KindRateLimited:
		return "数据源请求频率超限"
	default:
		return "数据源读取失败，请检查连接和指标绑定"
	}
}

func (p *Processor) queryBatchTelemetry(ctx context.Context, id uuid.UUID, asset string, start, end time.Time) ([]telemetrySeries, []qualityReportRow, error) {
	streams, err := p.queries.ListDataStreamsByDevice(ctx, id)
	if err != nil {
		return nil, nil, apperr.Wrap(apperr.KindInternal, "读取设备指标列表失败", err)
	}
	formulas, err := p.computed.FormulasByStream(ctx, id)
	if err != nil {
		return nil, nil, apperr.Wrap(apperr.KindInternal, "读取设备计算指标定义失败", err)
	}
	var result []telemetrySeries
	var issues []qualityReportRow
	raw := map[string]telemetry.Series{}
	failed := map[string]string{}
	report := func(stream sqlc.DataStream, status, reason string, count int) {
		issues = append(issues, qualityReportRow{asset, "telemetry", fmt.Sprintf("%s [%s]", stream.Name, stream.Code), status, count, reason})
	}
	// Computed definitions may precede their inputs. Read each raw stream only once.
	for _, stream := range streams {
		if stream.Type != "telemetry" || stream.Status != "active" {
			continue
		}
		if _, computed := formulas[stream.ID]; computed {
			continue
		}
		item, err := p.queryTelemetryStreamFull(ctx, stream, start, end)
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		if err != nil {
			failed[stream.Code] = safeReadReason(err)
			report(stream, "missing", failed[stream.Code], 0)
			continue
		}
		result = append(result, item)
		raw[stream.Code] = telemetry.Series{Code: stream.Code, Points: item.Points}
	}
	var metadata map[string]float64
	var metadataErr error
	if len(formulas) > 0 {
		metadata, metadataErr = p.computed.NumericMetadata(ctx, id)
	}
	for _, stream := range streams {
		formula, ok := formulas[stream.ID]
		if !ok || stream.Type != "telemetry" || stream.Status != "active" {
			continue
		}
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		expr, err := computedstream.Compile(formula)
		if err != nil || len(expr.StreamCodes()) == 0 {
			report(stream, "missing", "计算公式无效或未引用原始指标", 0)
			continue
		}
		inputs := make([]telemetry.Series, 0, len(expr.StreamCodes()))
		reason := ""
		for _, code := range expr.StreamCodes() {
			input, ok := raw[code]
			if !ok {
				reason = "依赖指标 " + code + " 不存在或未启用"
				if detail := failed[code]; detail != "" {
					reason = "依赖指标 " + code + "：" + detail
				}
				break
			}
			inputs = append(inputs, input)
		}
		for _, key := range expr.MetadataKeys() {
			if metadataErr != nil {
				reason = "设备元数据读取失败"
				break
			}
			if _, ok := metadata[key]; !ok {
				reason = "缺少数值型设备元数据 " + key
				break
			}
		}
		if reason != "" {
			report(stream, "missing", reason, 0)
			continue
		}
		points, missing, invalid := telemetry.EvaluateComputedPoints(expr, metadata, inputs)
		if missing+invalid > 0 {
			reason = fmt.Sprintf("依赖指标时间点缺失 %d 条，公式计算失败 %d 条", missing, invalid)
			if len(points) == 0 {
				report(stream, "missing", reason, 0)
				continue
			}
			report(stream, "partial", reason, len(points))
		}
		item := telemetrySeries{DataStreamID: stream.ID, DeviceID: id, Code: stream.Code, Name: stream.Name, Points: points}
		if stream.Unit != nil {
			item.Unit = *stream.Unit
		}
		result = append(result, item)
	}
	if len(result) == 0 && len(issues) == 0 {
		issues = append(issues, qualityReportRow{asset, "telemetry", "遥测数据", "missing", 0, "没有已启用的采集指标"})
	}
	return result, issues, ctx.Err()
}
