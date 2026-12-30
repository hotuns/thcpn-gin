package billing

import (
	"context"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/systemsettings"
)

type Rights map[string]int

var limits = map[string]int{"history_days": 36500, "export_days": 36500, "monthly_download_gb": 1048576, "api_per_minute": 100000, "api_keys": 10000,
	"api_read": 1, "push": 1, "processing": 1, "original": 1, "batch_export": 1, "advanced_alerts": 1}

// Resolve all active rows in one lookup. Overrides win even when an add-on was granted later.
const activeRights = `(SELECT coalesce(jsonb_object_agg(g.feature,g.value ORDER BY (g.kind='override'),g.created_at,g.id),'{}'::jsonb)
 FROM workspace_entitlement_grants g WHERE g.workspace_id=w.id AND g.revoked_at IS NULL
 AND g.starts_at<=now() AND (g.ends_at IS NULL OR g.ends_at>now()))`

func (s *Service) rights(ctx context.Context, pro, unlimited bool, grants Rights) Rights {
	r := Rights{"history_days": s.BaseHistoryDays(ctx), "export_days": s.BaseExportDays(ctx), "api_per_minute": systemsettings.Int(ctx, "api_per_minute", 600), "api_keys": systemsettings.Int(ctx, "billing_api_keys", 0)}
	for _, key := range []string{"processing", "original", "batch_export", "advanced_alerts", "api_read", "push"} {
		fallback := 0
		if pro && key != "api_read" && key != "push" {
			fallback = 1
		}
		prefix := "base_"
		if pro {
			prefix = "pro_"
		}
		r[key] = systemsettings.Int(ctx, prefix+key, fallback)
		// Unlimited billing or a demo account does not grant access to the external API.
		if unlimited && key != "api_read" {
			r[key] = 1
		}
	}
	if pro || unlimited {
		r["history_days"] = 0
		r["export_days"] = 0
	}
	for k, v := range grants {
		if !unlimited || k == "api_read" || k == "api_keys" || k == "api_per_minute" {
			r[k] = v
		}
	}
	if unlimited {
		return r
	}
	if _, ok := grants["monthly_download_gb"]; !ok && (pro || r["original"] == 1 || r["processing"] == 1 || r["batch_export"] == 1) {
		r["monthly_download_gb"] = int(s.monthlyLimit(ctx) / (1 << 30))
	}
	return r
}
func (s *Service) quota(ctx context.Context, pro bool, r, grants Rights) int64 {
	if gb, ok := grants["monthly_download_gb"]; ok {
		return int64(gb) << 30
	}
	if pro || r["original"] == 1 || r["processing"] == 1 || r["batch_export"] == 1 {
		return s.monthlyLimit(ctx)
	}
	return 0
}

// Effective avoids aggregating download usage on the API, telemetry and alert hot paths.
func (s *Service) Effective(ctx context.Context, id uuid.UUID) (Rights, error) {
	return s.effective(ctx, id, nil)
}

// Only the key management page needs the dates. Read them in the same snapshot
// as the permission, with the same precedence as activeRights.
func (s *Service) effective(ctx context.Context, id uuid.UUID, access *OpenAPIAccess) (Rights, error) {
	ctx, err := s.policyContext(ctx)
	if err != nil {
		return nil, err
	}
	var now time.Time
	var started, paidEnd, giftEnd, grantEnd, previousEnd *time.Time
	var demo bool
	var grants Rights
	query := `SELECT now(), a.professional_started_at, a.professional_expires_at,
 w.is_demo_workspace,` + giftExpiry + `,` + activeRights
	args := []any{&now, &started, &paidEnd, &demo, &giftEnd, &grants}
	if access != nil {
		query += `,
 (SELECT g.ends_at FROM workspace_entitlement_grants g
  WHERE g.workspace_id=w.id AND g.feature='api_read' AND g.revoked_at IS NULL
   AND g.starts_at<=now() AND (g.ends_at IS NULL OR g.ends_at>now())
  ORDER BY (g.kind='override') DESC,g.created_at DESC,g.id DESC LIMIT 1),
 (SELECT max(g.ends_at) FROM workspace_entitlement_grants g
  WHERE g.workspace_id=w.id AND g.feature='api_read' AND g.value=1
   AND g.revoked_at IS NULL AND g.ends_at<=now())`
		args = append(args, &grantEnd, &previousEnd)
	}
	query += ` FROM workspaces w LEFT JOIN workspace_billing_accounts a ON a.workspace_id=w.id WHERE w.id=$1`
	if err = s.db.QueryRow(ctx, query, id).Scan(args...); err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "load effective workspace rights", err)
	}
	paid, gifted := active(started, paidEnd, now), giftEnd != nil && giftEnd.After(now)
	r, _ := s.planRights(ctx, paid, gifted, demo || !s.Enabled(ctx), grants)
	if access != nil {
		if started == nil || started.After(now) {
			paidEnd = nil
		}
		*access = resolveOpenAPI(ctx, r, grants, now, paidEnd, giftEnd, grantEnd, previousEnd)
	}
	return r, nil
}

func (s *Service) Require(ctx context.Context, id uuid.UUID, key string) error {
	rights, err := s.Effective(ctx, id)
	if err != nil {
		return err
	}
	if rights[key] != 1 {
		label := map[string]string{"original": "原图下载", "processing": "数据处理", "advanced_alerts": "高级预警"}[key]
		return apperr.New(apperr.KindPermissionDenied, "当前组织未开通"+label+"服务")
	}
	return nil
}
func (s *Service) RequireAdvancedAlerts(ctx context.Context, id uuid.UUID) error {
	return s.Require(ctx, id, "advanced_alerts")
}

type Grant struct {
	ID           uuid.UUID  `json:"id"`
	Kind         string     `json:"kind"`
	Feature      string     `json:"feature"`
	Value        *int       `json:"value"`
	StartsAt     *time.Time `json:"starts_at"`
	EndsAt       *time.Time `json:"ends_at"`
	Amount       int64      `json:"amount_cents"`
	Reference    string     `json:"reference_no"`
	Reason       string     `json:"reason"`
	RevokedAt    *time.Time `json:"revoked_at"`
	RevokeReason *string    `json:"revoke_reason"`
}

func (s *Service) changeGrant(ctx context.Context, id, actor uuid.UUID, g Grant, revoke bool) error {
	g.Reason = strings.TrimSpace(g.Reason)
	if n := len([]rune(g.Reason)); n < 5 || n > 300 {
		return apperr.New(apperr.KindInvalidArgument, "原因需填写 5 至 300 个字符")
	}
	if revoke {
		tag, err := s.db.Exec(ctx, `UPDATE workspace_entitlement_grants SET revoked_at=now(),revoked_by=$3,revoke_reason=$4 WHERE workspace_id=$1 AND id=$2 AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at>now())`, id, g.ID, actor, g.Reason)
		if err != nil {
			return apperr.Wrap(apperr.KindInternal, "撤销授权失败", err)
		}
		if tag.RowsAffected() != 1 {
			return apperr.New(apperr.KindConflict, "授权不存在或已失效")
		}
		return nil
	}
	now := time.Now().UTC()
	if g.StartsAt == nil {
		g.StartsAt = &now
	}
	max, ok := limits[g.Feature]
	if !ok || g.Value == nil || *g.Value < 0 || *g.Value > max || ((g.Feature == "api_per_minute" || g.Feature == "monthly_download_gb") && *g.Value == 0) ||
		(g.Kind != "addon" && g.Kind != "override") || (g.Kind == "addon" && (max != 1 || *g.Value != 1)) ||
		g.Amount < 0 || len([]rune(g.Reference)) > 128 || (g.Amount > 0 && strings.TrimSpace(g.Reference) == "") ||
		(g.EndsAt != nil && (!g.EndsAt.After(*g.StartsAt) || !g.EndsAt.After(now))) {
		return apperr.New(apperr.KindInvalidArgument, "请核对授权类型、权益值、合同号和有效期")
	}
	tag, err := s.db.Exec(ctx, `INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,starts_at,ends_at,amount_cents,reference_no,reason,actor_admin_id)
 SELECT id,$2,$3,$4,$5,$6,$7,$8,$9,$10 FROM workspaces WHERE id=$1`, id, g.Kind, g.Feature, *g.Value, g.StartsAt, g.EndsAt, g.Amount, strings.TrimSpace(g.Reference), g.Reason, actor)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "新增授权失败", err)
	}
	if tag.RowsAffected() != 1 {
		return apperr.New(apperr.KindNotFound, "组织不存在")
	}
	return nil
}
func (h *Handler) AdminEntitlement(c *gin.Context) {
	id, ok := parseWorkspaceID(c)
	if !ok {
		return
	}
	actor, ok := adminActor(c)
	if !ok {
		return
	}
	var g Grant
	if c.ShouldBindJSON(&g) != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "授权参数无效"))
		return
	}
	revoke := c.Param("grant_id") != ""
	action := "billing.entitlement.grant"
	if revoke {
		action = "billing.entitlement.revoke"
		var err error
		g.ID, err = uuid.Parse(c.Param("grant_id"))
		if err != nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "授权编号无效"))
			return
		}
	}
	if err := h.service.changeGrant(c.Request.Context(), id, actor, g, revoke); err != nil {
		h.record(c, id, action, audit.ResultFailure, apperr.MessageOf(err))
		httpx.WriteAppError(c, err)
		return
	}
	if h.record(c, id, action, audit.ResultSuccess, g.Reason) {
		c.JSON(200, gin.H{"ok": true})
	}
}
