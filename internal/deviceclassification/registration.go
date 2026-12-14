package deviceclassification

import (
	"context"
	"strings"

	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/db/sqlc"
)

// Registration is platform metadata. Do not send it to the upstream device.
type Registration struct {
	ProductModelID *uuid.UUID `json:"product_model_id"`
	HardwareSN     string     `json:"hardware_sn"`
	ICCID          string     `json:"iccid"`
}

func (r *Registration) Validate(ctx context.Context, db sqlc.DBTX, family string) error {
	r.HardwareSN = strings.TrimSpace(r.HardwareSN)
	if len(r.HardwareSN) > 128 {
		return apperr.New(apperr.KindInvalidArgument, "硬件 SN 最多 128 字节")
	}
	card, err := NormalizeICCID(r.ICCID)
	if err != nil {
		return err
	}
	r.ICCID = card
	if r.ProductModelID == nil {
		return nil
	}
	return ValidateProductModel(ctx, db, *r.ProductModelID, "device", family)
}

// Initialize only inside the transaction inserting a new asset. Replays of an
// existing source must preserve any edits made since the initial registration.
func (r Registration) Initialize(ctx context.Context, tx sqlc.DBTX, deviceID uuid.UUID, family string) error {
	if r.ProductModelID == nil && r.HardwareSN == "" && r.ICCID == "" {
		return nil
	}
	if err := r.Validate(ctx, tx, family); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE devices SET product_model_id=$2, hardware_sn=NULLIF($3,''), iccid=NULLIF($4,'') WHERE id=$1`, deviceID, r.ProductModelID, r.HardwareSN, r.ICCID)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "保存设备基础资料失败", err)
	}
	return nil
}

func IsOperation(code string) bool {
	return code == "firmware_update" || code == "calibratable"
}
func NormalizeICCID(value string) (string, error) {
	value = strings.ToUpper(strings.TrimSpace(value))
	if value == "" {
		return "", nil
	}
	if len(value) != 19 && len(value) != 20 {
		return "", apperr.New(apperr.KindInvalidArgument, "ICCID 应为 19 或 20 位数字或字母 A–F")
	}
	for _, char := range value {
		if (char < '0' || char > '9') && (char < 'A' || char > 'F') {
			return "", apperr.New(apperr.KindInvalidArgument, "ICCID 应为 19 或 20 位数字或字母 A–F")
		}
	}
	return value, nil
}
