package thcpn

import (
	"context"
	"database/sql"

	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
)

func (s *Service) ConfigHistory(ctx context.Context, id uuid.UUID, before int64) ([]platform.DeviceConfig, error) {
	db, ref, err := s.openTHCPNDevice(ctx, id)
	if err != nil {
		return nil, err
	}
	return readConfigHistory(ctx, db, ref.ExternalDeviceID, before)
}
func readConfigHistory(ctx context.Context, db *sql.DB, id, before int64) ([]platform.DeviceConfig, error) {
	const query = "SELECT id, device_id, data, image, control, CAST(version AS CHAR), CAST(uuid AS CHAR), is_mg, created_at, updated_at FROM device_config WHERE device_id = ? AND deleted_at IS NULL AND (? = 0 OR id < ?) ORDER BY id DESC LIMIT ?"
	rows, err := db.QueryContext(ctx, query, id, before, before, platform.ConfigHistorySize+1)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "读取配置历史失败", err)
	}
	defer rows.Close()
	items := make([]platform.DeviceConfig, 0, platform.ConfigHistorySize+1)
	for rows.Next() {
		item, err := scanTHCPNDeviceConfig(rows)
		if err != nil {
			return nil, apperr.Wrap(apperr.KindDataSource, "读取历史版本失败", err)
		}
		items = append(items, thcpnDeviceConfigFromExternal(item))
	}
	if err := rows.Err(); err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "读取配置历史失败", err)
	}
	return items, nil
}
