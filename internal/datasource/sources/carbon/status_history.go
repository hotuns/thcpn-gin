package carbon

import (
	"context"
	"database/sql"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"time"
)

func (s *Service) ReadStatusHistory(ctx context.Context, id uuid.UUID, metric string, start, end time.Time) ([]platform.TelemetryPoint, error) {
	ref, db, err := s.openCarbonDeviceSource(ctx, id)
	if err != nil {
		return nil, err
	}
	return readInformationHistory(ctx, db, ref.ExternalID, metric, start, end)
}

func readInformationHistory(ctx context.Context, db *sql.DB, id int64, metric string, start, end time.Time) ([]platform.TelemetryPoint, error) {
	var history platform.StatusSamples
	column := "battery"
	if metric == "signal" {
		column = "`signal`"
	} else if metric != "battery" {
		return nil, apperr.New(apperr.KindInvalidArgument, "不支持的状态项目")
	}
	rows, err := db.QueryContext(ctx, "SELECT created_at, "+column+" FROM device_informations WHERE device_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at <= ? ORDER BY created_at, id LIMIT ?", id, start, end, history.Remaining())
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "查询碳汇设备状态历史失败", err)
	}
	if err = history.Read(rows, metric); err != nil {
		return nil, err
	}
	return history.Points, nil
}
