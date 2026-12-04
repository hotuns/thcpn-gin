package billing

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/systemsettings"
)

// Paid contracts remain in the account. Each order has an independent, non-stacking window.
const giftExpiry = `(SELECT max(g.ends_at) FROM workspace_plan_grants g
 WHERE g.workspace_id=w.id AND g.device_counts IS NOT NULL AND g.starts_at<=now())`

func giftRates(ctx context.Context) Rights {
	rates := Rights{"standard": 20, "camera": 100, "gateway": 20, "carbon": 50}
	for k, v := range rates {
		rates[k] = systemsettings.Int(ctx, "gift_"+k+"_gb", v)
	}
	return rates
}

func active(start, end *time.Time, now time.Time) bool {
	return start != nil && !start.After(now) && end != nil && end.After(now)
}

func (s *Service) planRights(ctx context.Context, paid, gift, unlimited bool, grants Rights) (Rights, int64) {
	pro := paid || gift
	rights := s.rights(ctx, pro, unlimited, grants)
	if unlimited {
		return rights, 0
	}
	// An independent file-service grant keeps its own monthly allowance.
	independent := grants["original"] == 1 || grants["processing"] == 1 || grants["batch_export"] == 1
	if _, override := grants["monthly_download_gb"]; gift && !paid && !override && !independent {
		rights["monthly_download_gb"] = 0
		return rights, 0
	}
	return rights, s.quota(ctx, pro, rights, grants)
}

func (s *Service) grantPurchase(ctx context.Context, workspace, admin uuid.UUID, in GrantProfessionalInput) (Summary, error) {
	ctx, err := s.policyContext(ctx)
	if err != nil {
		return Summary{}, err
	}
	start, err := time.ParseInLocation(time.DateOnly, in.PurchaseDate, beijing)
	if err != nil || start.After(time.Now()) || in.EndsAt != nil || in.StartsAt != nil || in.DurationMonths != 0 || in.AmountCents != 0 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "请填写实际采购日期，赠送期固定为一年，授权金额为零")
	}
	end := start.AddDate(1, 0, 0)
	if !end.After(time.Now()) {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "该采购订单已超过一年赠送期")
	}
	rates := giftRates(ctx)
	var total int64
	count := 0
	for key, n := range in.DeviceCounts {
		rate, ok := rates[key]
		if !ok || n < 0 || n > 10000 {
			return Summary{}, apperr.New(apperr.KindInvalidArgument, "设备类别或台数无效")
		}
		total += int64(rate) * int64(n) << 30
		count += n
	}
	if count < 1 || count > 10000 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "请填写 1 至 10000 台采购设备")
	}
	if in.ExpectedGiftBytes != nil && *in.ExpectedGiftBytes != total {
		return Summary{}, apperr.New(apperr.KindConflict, "赠送标准已变更，请刷新后重新确认")
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Summary{}, err
	}
	defer tx.Rollback(ctx)
	var duplicate bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM workspace_plan_grants WHERE source_type='device_order' AND lower(btrim(reference_no))=lower($1))`, in.ReferenceNo).Scan(&duplicate)
	if err != nil {
		return Summary{}, err
	}
	if duplicate {
		return Summary{}, duplicateOrder()
	}
	_, err = tx.Exec(ctx, `INSERT INTO workspace_plan_grants(workspace_id,source_type,reference_no,amount_cents,starts_at,ends_at,reason,actor_admin_id,device_counts,gifted_bytes)
 VALUES($1,'device_order',$2,0,$3,$4,$5,$6,$7,$8)`, workspace, in.ReferenceNo, start, end, in.Reason, admin, in.DeviceCounts, total)
	if err != nil {
		if strings.Contains(err.Error(), "purchase_gift_order_unique") || strings.Contains(err.Error(), "workspace_plan_grants_reference_unique") {
			return Summary{}, duplicateOrder()
		}
		return Summary{}, apperr.Wrap(apperr.KindInternal, "record purchase gift", err)
	}
	if total > 0 {
		if err = creditPack(ctx, tx, workspace, admin, AddTrafficPackInput{Bytes: total, ReferenceNo: in.ReferenceNo, Reason: "设备采购赠送 · " + in.Reason}); err != nil {
			return Summary{}, err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return Summary{}, err
	}
	return s.Summary(ctx, workspace)
}

func duplicateOrder() error {
	return apperr.New(apperr.KindConflict, "该采购订单已发放过权益，请勿重复登记")
}

func creditPack(ctx context.Context, tx pgx.Tx, id, admin uuid.UUID, in AddTrafficPackInput) error {
	_, err := tx.Exec(ctx, `INSERT INTO workspace_traffic_pack_grants(workspace_id,bytes,price_cents,reference_no,reason,actor_admin_id) VALUES($1,$2,$3,NULLIF($4,''),$5,$6)`, id, in.Bytes, in.PriceCents, in.ReferenceNo, in.Reason, admin)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "record traffic pack", err)
	}
	_, err = tx.Exec(ctx, `INSERT INTO workspace_billing_accounts(workspace_id,traffic_pack_balance_bytes) VALUES($1,$2)
 ON CONFLICT(workspace_id) DO UPDATE SET traffic_pack_balance_bytes=workspace_billing_accounts.traffic_pack_balance_bytes+excluded.traffic_pack_balance_bytes,updated_at=now()`, id, in.Bytes)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "credit traffic pack", err)
	}
	return nil
}
