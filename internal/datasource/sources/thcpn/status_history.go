package thcpn

import (
	"context"
	"database/sql"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"time"
)

func (s *Service) ReadStatusHistory(ctx context.Context, id uuid.UUID, metric string, start, end time.Time) ([]platform.TelemetryPoint, error) {
	db, ref, err := s.openTHCPNDevice(ctx, id)
	if err != nil {
		return nil, err
	}
	tables, err := existingTHCPNTables(ctx, db, thcpnAttributeTablePrefix)
	if err != nil {
		return nil, err
	}
	return readAttributeHistory(ctx, db, tables, ref.ExternalDeviceID, metric, start, end)
}

func readAttributeHistory(ctx context.Context, db *sql.DB, tables map[string]bool, id int64, metric string, start, end time.Time) ([]platform.TelemetryPoint, error) {
	var history platform.StatusSamples
	for _, month := range monthsBetween(start, end) {
		table := monthTable(thcpnAttributeTablePrefix, month)
		if !thcpnAttributeTablePattern.MatchString(table) || !tables[table] {
			continue
		}
		rows, err := db.QueryContext(ctx, "SELECT ts, value FROM "+table+" WHERE device_id = ? AND attribute = ? AND deleted_at IS NULL AND ts >= ? AND ts <= ? ORDER BY ts, id LIMIT ?", id, metric, start, end, history.Remaining())
		if err != nil {
			return nil, apperr.Wrap(apperr.KindDataSource, "查询设备属性历史失败", err)
		}
		if err = history.Read(rows, metric); err != nil {
			return nil, err
		}
	}
	return history.Points, nil
}
