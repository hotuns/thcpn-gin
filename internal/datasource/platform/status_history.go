package platform

import (
	"context"
	"database/sql"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"time"
)

type StatusHistoryReader interface {
	ReadStatusHistory(context.Context, uuid.UUID, string, time.Time, time.Time) ([]TelemetryPoint, error)
}

// Bound source work across partitions. Never return an incomplete curve as a full result.
const StatusHistoryLimit = 50000

type StatusSamples struct {
	Points  []TelemetryPoint
	scanned int
}

func (s *StatusSamples) Remaining() int { return StatusHistoryLimit + 1 - s.scanned }

func (s *StatusSamples) Read(rows *sql.Rows, metric string) error {
	defer rows.Close()
	for rows.Next() {
		s.scanned++
		if s.scanned > StatusHistoryLimit {
			return apperr.New(apperr.KindInvalidArgument, "单次运行状态查询最多 50000 条，请缩短时间范围")
		}
		var ts time.Time
		var raw sql.NullString
		if err := rows.Scan(&ts, &raw); err != nil {
			return apperr.Wrap(apperr.KindDataSource, "读取设备状态历史失败", err)
		}
		if v := StatusNumber(raw.String); v != nil && !ts.IsZero() {
			quality := "valid"
			if metric == "signal" && *v == 99 {
				quality = "unknown"
			}
			s.Points = append(s.Points, TelemetryPoint{Timestamp: ts.UTC(), Value: *v, Quality: quality})
		}
	}
	if err := rows.Err(); err != nil {
		return apperr.Wrap(apperr.KindDataSource, "读取设备状态历史失败", err)
	}
	return nil
}
