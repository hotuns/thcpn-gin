package device

import (
	"context"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/deviceclassification"
)

// The old checkbox API submits effective values. Only pin actual changes.
// The new editor sends the full override map, with missing keys inheriting.
func saveOperations(ctx context.Context, tx pgx.Tx, id uuid.UUID, codes []string, overrides map[string]bool, appendOnly bool) error {
	if appendOnly && overrides != nil {
		return apperr.New(apperr.KindInvalidArgument, "追加能力不能重置单台设置")
	}
	if _, err := tx.Exec(ctx, "SELECT id FROM devices WHERE id=$1 FOR UPDATE", id); err != nil {
		return err
	}
	if overrides == nil {
		overrides = map[string]bool{}
		current, err := sqlc.New(tx).ListDeviceCapabilities(ctx, id)
		if err != nil {
			return err
		}
		for _, key := range []string{"firmware_update", "calibratable"} {
			enable := slices.Contains(codes, key)
			if (appendOnly && enable) || (!appendOnly && enable != slices.Contains(current, key)) {
				overrides[key] = enable
			}
		}
	} else {
		if _, err := tx.Exec(ctx, "DELETE FROM device_operation_overrides WHERE device_id=$1", id); err != nil {
			return err
		}
	}
	for key, enabled := range overrides {
		if !deviceclassification.IsOperation(key) {
			return apperr.New(apperr.KindInvalidArgument, "不支持该运维能力")
		}
		if _, err := tx.Exec(ctx, `INSERT INTO device_operation_overrides(device_id,capability_code,enabled) VALUES($1,$2,$3)
      ON CONFLICT(device_id,capability_code) DO UPDATE SET enabled=excluded.enabled`, id, key, enabled); err != nil {
			return err
		}
	}
	return nil
}
