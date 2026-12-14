package export

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/datasource/sources/lorawanv2"
	"thcpn-gin/internal/datastream"
)

type batchReader interface {
	QueryTelemetryBatch(context.Context, platform.DataSource, platform.TelemetryBatchQuery) (platform.TelemetryBatchResult, error)
}

type fullSeries struct {
	points   []platform.TelemetryPoint
	boundary map[platform.TelemetryPoint]struct{}
}

func (s *fullSeries) merge(points []platform.TelemetryPoint, start, end time.Time, maximum int) error {
	boundary := map[platform.TelemetryPoint]struct{}{}
	for _, point := range points {
		key := point
		key.Timestamp = point.Timestamp.UTC()
		if point.Timestamp.Equal(start) {
			if _, seen := s.boundary[key]; seen {
				continue
			}
		}
		if point.Timestamp.Equal(end) {
			boundary[key] = struct{}{}
		}
		s.points = append(s.points, point)
		if len(s.points) > maximum {
			return exportPointLimitError(maximum)
		}
	}
	s.boundary = boundary
	return nil
}

func (s *fullSeries) sorted() []platform.TelemetryPoint {
	sort.SliceStable(s.points, func(i, j int) bool { return s.points[i].Timestamp.Before(s.points[j].Timestamp) })
	return s.points
}

// Query all metrics on one node together. The runtime further partitions by
// observation window, adapter, gateway and node. Never retain a failed prefix.
func (p *Processor) indexedSeries(ctx context.Context, streams []datastream.DataStream, cfg batchExportConfig, asset, scope string) ([]telemetrySeries, []qualityReportRow, error) {
	groups := map[uuid.UUID][]platform.DataStreamBinding{}
	byID := map[uuid.UUID]*fullSeries{}
	failed := map[uuid.UUID]string{}
	for _, stream := range streams {
		b, err := p.dataSources.GetActiveDataStreamBinding(ctx, stream.ID)
		if err != nil {
			failed[stream.ID] = safeReadReason(err)
			continue
		}
		groups[b.DataSourceID] = append(groups[b.DataSourceID], b)
		byID[stream.ID] = &fullSeries{}
	}
	reader, batch := p.runtime.(batchReader)
	maximum := PointLimit(ctx)
	for sourceID, bindings := range groups {
		source, err := p.dataSources.GetDataSource(ctx, sourceID)
		if err != nil {
			for _, b := range bindings {
				failed[b.DataStreamID] = safeReadReason(err)
			}
			continue
		}
		if !batch {
			for _, b := range bindings {
				points, err := p.queryExportTelemetry(ctx, source, platform.TelemetryQuery{Binding: b, Start: cfg.StartTime, End: cfg.EndTime, Limit: p.cfg.MaxRows})
				if err != nil {
					failed[b.DataStreamID] = safeReadReason(err)
					continue
				}
				byID[b.DataStreamID].points = points
			}
			continue
		}
		err = forExportWindows(ctx, cfg.StartTime, cfg.EndTime, func(start, end time.Time) error {
			pending := make([]platform.DataStreamBinding, 0, len(bindings))
			for _, b := range bindings {
				if failed[b.DataStreamID] == "" {
					pending = append(pending, b)
				}
			}
			for limit := min(max(1, p.cfg.MaxRows), maximum); len(pending) > 0; limit = min(limit*2, maximum) {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				result, err := reader.QueryTelemetryBatch(ctx, source, platform.TelemetryBatchQuery{Bindings: pending, Start: start, End: end, Limit: limit})
				if ctx.Err() != nil {
					return ctx.Err()
				}
				var retry []platform.DataStreamBinding
				for _, b := range pending {
					id := b.DataStreamID
					series, ok := result.Series[id]
					switch {
					case err != nil:
						failed[id] = safeReadReason(err)
					case result.Errors[id] != "":
						failed[id] = lorawanv2.SafeHistoryReason(result.Errors[id])
					case !ok:
						failed[id] = "数据源未返回该指标"
					case !series.Complete || series.Sampled:
						if limit >= maximum {
							failed[id] = exportPointLimitError(maximum).Error()
						} else {
							retry = append(retry, b)
						}
					default:
						if err := byID[id].merge(series.Points, start, end, maximum); err != nil {
							failed[id] = safeReadReason(err)
						}
					}
				}
				pending = retry
			}
			return nil
		})
		if err != nil {
			return nil, nil, err
		}
	}
	var series []telemetrySeries
	var issues []qualityReportRow
	for _, stream := range streams {
		if reason := failed[stream.ID]; reason != "" {
			issues = append(issues, qualityReportRow{asset, "telemetry", fmt.Sprintf("%s · %s [%s]", scope, stream.Name, stream.Code), "missing", 0, reason})
			continue
		}
		item := telemetrySeries{DataStreamID: stream.ID, DeviceID: stream.DeviceID, Code: stream.Code, Name: stream.Name, Points: byID[stream.ID].sorted()}
		if stream.Unit != nil {
			item.Unit = *stream.Unit
		}
		series = append(series, item)
	}
	return series, issues, ctx.Err()
}
