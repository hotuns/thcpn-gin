package export

import (
	"context"
	"errors"
	"fmt"
	"thcpn-gin/internal/systemsettings"
	"time"

	"thcpn-gin/internal/apperr"
	platform "thcpn-gin/internal/datasource/platform"
)

const exportQueryWindow = 30 * 24 * time.Hour
const maxExportTelemetryPoints = 10_000_000

var errExportPointLimit = errors.New("export point limit exceeded")

func exportPointLimitError(maximum int) error {
	return apperr.Wrap(apperr.KindDataSource, fmt.Sprintf("每个指标单次最多导出 %d 条数据；当前指标超过上限，请缩短时间范围后分批导出", maximum), errExportPointLimit)
}

func PointLimit(ctx context.Context) int {
	return systemsettings.Int(ctx, "export_points", maxExportTelemetryPoints)
}

// Adjacent queries share their inclusive endpoint. Merge readers deduplicate that
// endpoint rather than subtracting time precision that differs between sources.
func forExportWindows(ctx context.Context, start, end time.Time, read func(time.Time, time.Time) error) error {
	if !end.After(start) {
		return apperr.New(apperr.KindInvalidArgument, "end_time must be after start_time")
	}
	for cursor := start; cursor.Before(end); {
		if err := ctx.Err(); err != nil {
			return err
		}
		next := cursor.Add(time.Duration(systemsettings.Int(ctx, "export_window_days", int(exportQueryWindow/(24*time.Hour)))) * 24 * time.Hour)
		if next.After(end) {
			next = end
		}
		if err := read(cursor, next); err != nil {
			return err
		}
		cursor = next
	}
	return nil
}

func (p *Processor) queryExportTelemetry(ctx context.Context, source platform.DataSource, req platform.TelemetryQuery) ([]platform.TelemetryPoint, error) {
	maximum := PointLimit(ctx)
	var merged fullSeries
	err := forExportWindows(ctx, req.Start, req.End, func(start, end time.Time) error {
		part := req
		part.Start = start
		part.End = end
		if part.Limit <= 0 {
			part.Limit = 100000
		}
		if part.Limit > maximum {
			part.Limit = maximum
		}
		var result platform.TelemetryResult
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			var err error
			result, err = p.runtime.QueryTelemetry(ctx, source, part)
			if err != nil {
				return err
			}
			if result.Complete && !result.Sampled {
				break
			}
			if part.Limit >= maximum {
				return exportPointLimitError(maximum)
			}
			part.Limit *= 2
			if part.Limit > maximum {
				part.Limit = maximum
			}
		}
		return merged.merge(result.Points, start, end, maximum)
	})
	if err != nil {
		return nil, err
	}
	return merged.sorted(), nil
}

func (p *Processor) queryExportMedia(ctx context.Context, source platform.DataSource, req platform.MediaQuery) ([]platform.MediaRecord, error) {
	var records []platform.MediaRecord
	type identity struct {
		id, key string
		ts      time.Time
	}
	previousBoundary := map[identity]struct{}{}
	err := forExportWindows(ctx, req.Start, req.End, func(start, end time.Time) error {
		part := req
		part.Start = start
		part.End = end
		part.Page = 1
		if part.PageSize <= 0 {
			part.PageSize = 100000
		}
		count := 0
		boundary := map[identity]struct{}{}
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			result, err := p.runtime.QueryMedia(ctx, source, part)
			if err != nil {
				return err
			}
			for _, record := range result.Items {
				key := identity{record.ID, record.ObjectKey, record.CapturedAt.UTC()}
				if record.CapturedAt.Equal(start) {
					if _, seen := previousBoundary[key]; seen {
						continue
					}
				}
				if record.CapturedAt.Equal(end) {
					boundary[key] = struct{}{}
				}
				records = append(records, record)
			}
			count += len(result.Items)
			if len(result.Items) == 0 || count >= result.Total || len(result.Items) < part.PageSize {
				break
			}
			part.Page++
		}
		previousBoundary = boundary
		return nil
	})
	if err != nil {
		return nil, err
	}
	return records, nil
}

func validateBatchReadResults(rows []qualityReportRow) error {
	var first *qualityReportRow
	packed := 0
	for _, row := range rows {
		if row.Status == "missing" && first == nil {
			first = &row
		}
		if row.Status == "packed" {
			packed += row.Count
		}
	}
	if first != nil && packed == 0 {
		return apperr.New(apperr.KindDataSource, fmt.Sprintf("导出未生成任何数据或图片：%s %s，%s", first.AssetNo, first.Name, first.Detail))
	}
	return nil
}
