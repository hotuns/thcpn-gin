package billing

import (
	"context"
	"errors"
	"sort"
	"strings"
	"thcpn-gin/internal/systemsettings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"thcpn-gin/internal/apperr"
)

const (
	PlanBase         = "base"
	PlanProfessional = "professional"
)

type Policy struct {
	ProfessionalAnnualPriceCents    int64
	ProfessionalDefaultMonths       int
	BaseHistoryDays                 int
	BaseExportDays                  int
	MonthlyDownloadLimitBytes       int64
	TrafficPackSizeBytes            int64
	TrafficPackPriceCents           int64
	ExpiryNoticeDays                []int
	DownloadUsageWarningPercentages []int
}

type Service struct {
	settings *systemsettings.Service
	enabled  bool
	db       *pgxpool.Pool
	policy   Policy
}

type Summary struct {
	GiftExpiresAt *time.Time `json:"gift_expires_at,omitempty"`
	PaidExpiresAt *time.Time `json:"paid_expires_at,omitempty"`
	GiftOnly      bool       `json:"gift_only"`
	GiftRates     Rights     `json:"gift_rates_gb"`

	Entitlements   Rights `json:"entitlements"`
	BaseRights     Rights `json:"base_rights"`
	ProRights      Rights `json:"professional_rights"`
	SubscribedPlan string `json:"subscribed_plan"`

	WorkspaceID                   uuid.UUID  `json:"workspace_id"`
	Plan                          string     `json:"plan"`
	ProfessionalStartedAt         *time.Time `json:"professional_started_at,omitempty"`
	ProfessionalExpiresAt         *time.Time `json:"professional_expires_at,omitempty"`
	FullHistory                   bool       `json:"full_history"`
	ProfessionalFeatures          bool       `json:"professional_features"`
	Unlimited                     bool       `json:"unlimited"`
	MonthlyDownloadLimitBytes     int64      `json:"monthly_download_limit_bytes"`
	MonthlyDownloadUsedBytes      int64      `json:"monthly_download_used_bytes"`
	MonthlyDownloadRemainingBytes int64      `json:"monthly_download_remaining_bytes"`
	TrafficPackBalanceBytes       int64      `json:"traffic_pack_balance_bytes"`
	UsagePercent                  float64    `json:"usage_percent"`
	WarningLevel                  int        `json:"warning_level"`
	DaysUntilExpiry               *int       `json:"days_until_expiry,omitempty"`
	Notices                       []Notice   `json:"notices"`
	ProfessionalAnnualPriceCents  int64      `json:"professional_annual_price_cents"`
	ProfessionalDefaultMonths     int        `json:"professional_default_months"`
	BaseHistoryDays               int        `json:"base_history_days"`
	BaseExportDays                int        `json:"base_export_days"`
	TrafficPackSizeBytes          int64      `json:"traffic_pack_size_bytes"`
	TrafficPackPriceCents         int64      `json:"traffic_pack_price_cents"`
}

type Notice struct {
	Code    string `json:"code"`
	Level   string `json:"level"`
	Message string `json:"message"`
}

type PlanGrant struct {
	DeviceCounts Rights `json:"device_counts,omitempty"`
	GiftedBytes  int64  `json:"gifted_bytes"`

	ID           uuid.UUID `json:"id"`
	WorkspaceID  uuid.UUID `json:"workspace_id"`
	SourceType   string    `json:"source_type"`
	ReferenceNo  *string   `json:"reference_no,omitempty"`
	AmountCents  int64     `json:"amount_cents"`
	StartsAt     time.Time `json:"starts_at"`
	EndsAt       time.Time `json:"ends_at"`
	Reason       string    `json:"reason"`
	ActorAdminID uuid.UUID `json:"actor_admin_id"`
	CreatedAt    time.Time `json:"created_at"`
}

type TrafficPackGrant struct {
	ID           uuid.UUID `json:"id"`
	WorkspaceID  uuid.UUID `json:"workspace_id"`
	Bytes        int64     `json:"bytes"`
	PriceCents   int64     `json:"price_cents"`
	ReferenceNo  *string   `json:"reference_no,omitempty"`
	Reason       string    `json:"reason"`
	ActorAdminID uuid.UUID `json:"actor_admin_id"`
	CreatedAt    time.Time `json:"created_at"`
}

type History struct {
	Grants            []Grant            `json:"entitlement_grants"`
	PlanGrants        []PlanGrant        `json:"plan_grants"`
	TrafficPackGrants []TrafficPackGrant `json:"traffic_pack_grants"`
}

type RiskWorkspace struct {
	WorkspaceID   uuid.UUID `json:"workspace_id"`
	WorkspaceName string    `json:"workspace_name"`
	Summary       Summary   `json:"billing"`
	Risks         []string  `json:"risks"`
}
type GrantProfessionalInput struct {
	PurchaseDate                    string
	DeviceCounts                    Rights
	ExpectedGiftBytes               *int64
	SourceType, ReferenceNo, Reason string
	AmountCents                     int64
	StartsAt, EndsAt                *time.Time
	DurationMonths                  int
}
type AddTrafficPackInput struct {
	Bytes, PriceCents   int64
	ReferenceNo, Reason string
}

type ReserveDownloadInput struct {
	WorkspaceID    uuid.UUID
	SourceType     string
	ResourceID     *uuid.UUID
	ObjectKey      string
	Bytes          int64
	ActorUserID    *uuid.UUID
	IdempotencyKey string
}

func NewService(db *pgxpool.Pool, policy Policy) *Service {
	policy.ExpiryNoticeDays = append([]int(nil), policy.ExpiryNoticeDays...)
	policy.DownloadUsageWarningPercentages = append([]int(nil), policy.DownloadUsageWarningPercentages...)
	sort.Sort(sort.Reverse(sort.IntSlice(policy.ExpiryNoticeDays)))
	sort.Ints(policy.DownloadUsageWarningPercentages)
	return &Service{db: db, policy: policy, enabled: true}
}

func (s *Service) BaseHistoryDays(contexts ...context.Context) int {
	return systemsettings.Int(systemsettings.Context(contexts...), "base_history_days", s.policy.BaseHistoryDays)
}
func (s *Service) BaseExportDays(contexts ...context.Context) int {
	return systemsettings.Int(systemsettings.Context(contexts...), "base_export_days", s.policy.BaseExportDays)
}

func monthStart(now time.Time) time.Time {
	y, m, _ := now.UTC().Date()
	return time.Date(y, m, 1, 0, 0, 0, 0, time.UTC)
}

func (s *Service) Summary(ctx context.Context, workspaceID uuid.UUID) (Summary, error) {
	var settingsErr error
	ctx, settingsErr = s.policyContext(ctx)
	if settingsErr != nil {
		return Summary{}, settingsErr
	}

	if workspaceID == uuid.Nil {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "workspace id is required")
	}
	now := time.Now().UTC()
	month := monthStart(now)
	var started, expires, gift *time.Time
	var pack, used int64
	var grants Rights
	var demo bool
	err := s.db.QueryRow(ctx, `
		SELECT a.professional_started_at, a.professional_expires_at,
			COALESCE(a.traffic_pack_balance_bytes, 0),
			COALESCE((SELECT sum(u.monthly_bytes) FROM workspace_download_usage u WHERE u.workspace_id=$1 AND u.usage_month=$2), 0),
			w.is_demo_workspace,`+giftExpiry+`, `+activeRights+`
		FROM workspaces w LEFT JOIN workspace_billing_accounts a ON a.workspace_id=w.id WHERE w.id=$1
	`, workspaceID, month).Scan(&started, &expires, &pack, &used, &demo, &gift, &grants)
	if errors.Is(err, pgx.ErrNoRows) {
		return Summary{}, apperr.New(apperr.KindNotFound, "workspace not found")
	}
	if err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "load workspace billing", err)
	}
	return s.resolvePlan(workspaceID, started, expires, gift, pack, used, now, ctx, grants, demo), nil
}

func (s *Service) makeSummary(workspaceID uuid.UUID, started, expires *time.Time, pack, used int64, now time.Time, contexts ...context.Context) Summary {
	return s.resolve(workspaceID, started, expires, pack, used, now, systemsettings.Context(contexts...), nil, false)
}
func (s *Service) resolve(workspaceID uuid.UUID, started, expires *time.Time, pack, used int64, now time.Time, ctx context.Context, grants Rights, demo bool) Summary {
	return s.resolvePlan(workspaceID, started, expires, nil, pack, used, now, ctx, grants, demo)
}
func (s *Service) resolvePlan(workspaceID uuid.UUID, started, expires, gift *time.Time, pack, used int64, now time.Time, ctx context.Context, grants Rights, demo bool) Summary {
	paid := active(started, expires, now)
	gifted := gift != nil && gift.After(now)
	professional := paid || gifted
	paidEnd := expires
	if gifted && (!paid || gift.After(*expires)) {
		expires = gift
	}
	if !professional && gift != nil && (expires == nil || gift.After(*expires)) {
		expires = gift
	}
	unlimited := demo || !s.Enabled(ctx)
	rights, limit := s.planRights(ctx, paid, gifted, unlimited, grants)
	remaining := limit - used
	if remaining < 0 {
		remaining = 0
	}
	result := Summary{GiftRates: giftRates(ctx), GiftOnly: gifted && !paid, GiftExpiresAt: gift, PaidExpiresAt: paidEnd, Entitlements: rights, BaseRights: s.rights(ctx, false, false, nil), ProRights: s.rights(ctx, true, false, nil), WorkspaceID: workspaceID, Plan: PlanBase, ProfessionalStartedAt: started, ProfessionalExpiresAt: expires,
		MonthlyDownloadLimitBytes: limit, MonthlyDownloadUsedBytes: used, MonthlyDownloadRemainingBytes: remaining, TrafficPackBalanceBytes: pack, Notices: []Notice{},
		ProfessionalAnnualPriceCents: int64(systemsettings.Int(ctx, "professional_price_cents", int(s.policy.ProfessionalAnnualPriceCents))), ProfessionalDefaultMonths: s.policy.ProfessionalDefaultMonths,
		BaseHistoryDays: s.BaseHistoryDays(ctx), BaseExportDays: s.BaseExportDays(ctx),
		TrafficPackSizeBytes: s.policy.TrafficPackSizeBytes, TrafficPackPriceCents: int64(systemsettings.Int(ctx, "traffic_pack_cents", int(s.policy.TrafficPackPriceCents)))}
	if gb := systemsettings.Int(ctx, "traffic_pack_gb", 0); gb > 0 {
		result.TrafficPackSizeBytes = int64(gb) << 30
	}
	if professional {
		result.Plan = PlanProfessional
		result.FullHistory = true
		result.ProfessionalFeatures = true
		days := int(expires.Sub(now).Hours() / 24)
		if days < 0 {
			days = 0
		}
		result.DaysUntilExpiry = &days
		if len(s.policy.ExpiryNoticeDays) > 0 && days <= s.policy.ExpiryNoticeDays[0] {
			level := expiryNoticeLevel(days, s.policy.ExpiryNoticeDays)
			result.Notices = append(result.Notices, Notice{Code: "professional_expiring", Level: level, Message: "专业版将在近期到期"})
		}
	}
	if limit > 0 {
		result.UsagePercent = float64(used) * 100 / float64(limit)
	}
	for _, threshold := range s.policy.DownloadUsageWarningPercentages {
		if result.UsagePercent >= float64(threshold) {
			result.WarningLevel = threshold
		}
	}
	if result.WarningLevel > 0 {
		level := "warning"
		if result.WarningLevel == s.policy.DownloadUsageWarningPercentages[len(s.policy.DownloadUsageWarningPercentages)-1] {
			level = "error"
		}
		result.Notices = append(result.Notices, Notice{Code: "download_usage_warning", Level: level, Message: "本月下载额度即将用尽"})
	}
	result.SubscribedPlan = result.Plan
	result.FullHistory = rights["history_days"] == 0
	if unlimited {
		result.Plan = PlanProfessional
		result.FullHistory = true
		result.ProfessionalFeatures = true
		result.Unlimited = true
		result.MonthlyDownloadLimitBytes = 0
		result.MonthlyDownloadRemainingBytes = 0
		result.UsagePercent = 0
		result.WarningLevel = 0
		result.Notices = []Notice{}
	}
	return result
}

func expiryNoticeLevel(days int, thresholds []int) string {
	level := "info"
	for index, threshold := range thresholds {
		if days <= threshold && index > 0 {
			level = "warning"
		}
	}
	if len(thresholds) > 1 && days <= thresholds[len(thresholds)-1] {
		level = "error"
	}
	return level
}

func (s *Service) ReserveDownload(ctx context.Context, in ReserveDownloadInput) error {
	var settingsErr error
	ctx, settingsErr = s.policyContext(ctx)
	if settingsErr != nil {
		return settingsErr
	}

	if in.WorkspaceID == uuid.Nil || in.Bytes <= 0 || strings.TrimSpace(in.ObjectKey) == "" || strings.TrimSpace(in.IdempotencyKey) == "" {
		return apperr.New(apperr.KindInvalidArgument, "valid download reservation details are required")
	}
	switch in.SourceType {
	case "media", "export", "processing", "api_file":
	default:
		return apperr.New(apperr.KindInvalidArgument, "invalid download source type")
	}
	if !s.Enabled(ctx) {
		return recordFreeDownload(ctx, s.db, in)
	}
	var demo bool
	if err := s.db.QueryRow(ctx, `SELECT is_demo_workspace FROM workspaces WHERE id=$1`, in.WorkspaceID).Scan(&demo); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.New(apperr.KindNotFound, "workspace not found")
		}
		return apperr.Wrap(apperr.KindInternal, "load workspace download policy", err)
	}
	if demo {
		return recordFreeDownload(ctx, s.db, in)
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "begin download reservation", err)
	}
	defer tx.Rollback(ctx)
	var started, expires, gift *time.Time
	var pack int64
	var grants Rights
	if _, err = tx.Exec(ctx, `INSERT INTO workspace_billing_accounts(workspace_id) VALUES($1) ON CONFLICT DO NOTHING`, in.WorkspaceID); err != nil {
		return apperr.Wrap(apperr.KindInternal, "initialize account", err)
	}
	err = tx.QueryRow(ctx, `SELECT a.professional_started_at,a.professional_expires_at,a.traffic_pack_balance_bytes,`+giftExpiry+`,`+activeRights+` FROM workspace_billing_accounts a JOIN workspaces w ON w.id=a.workspace_id WHERE w.id=$1 FOR UPDATE OF a`, in.WorkspaceID).Scan(&started, &expires, &pack, &gift, &grants)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "lock billing account", err)
	}
	now := time.Now().UTC()
	gifted := gift != nil && gift.After(now)
	r, limit := s.planRights(ctx, active(started, expires, now), gifted, false, grants)
	feature := map[string]string{"media": "original", "processing": "processing", "api_file": "api_read"}[in.SourceType]

	if !gifted && limit == 0 && (in.SourceType == "export" || (in.SourceType == "api_file" && r["api_read"] == 1)) {
		if err := recordFreeDownload(ctx, tx, in); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}
	if (!gifted && limit == 0) || (feature != "" && r[feature] != 1) {
		return apperr.New(apperr.KindPermissionDenied, "当前组织未开通该文件下载服务")
	}
	var exists bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM workspace_download_usage WHERE workspace_id=$1 AND idempotency_key=$2)`, in.WorkspaceID, in.IdempotencyKey).Scan(&exists)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "check download reservation", err)
	}
	if exists {
		return tx.Commit(ctx)
	}
	month := monthStart(now)
	var used int64
	err = tx.QueryRow(ctx, `SELECT COALESCE(sum(monthly_bytes),0) FROM workspace_download_usage WHERE workspace_id=$1 AND usage_month=$2`, in.WorkspaceID, month).Scan(&used)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "load monthly download usage", err)
	}
	monthlyAvailable := limit - used
	if monthlyAvailable < 0 {
		monthlyAvailable = 0
	}
	monthlyBytes := in.Bytes
	if monthlyBytes > monthlyAvailable {
		monthlyBytes = monthlyAvailable
	}
	packBytes := in.Bytes - monthlyBytes
	if packBytes > pack {
		return &apperr.Error{Kind: apperr.KindPermissionDenied, Message: "download allowance exhausted", Details: map[string]any{
			"reason": "DOWNLOAD_ALLOWANCE", "required_bytes": in.Bytes, "remaining_bytes": monthlyAvailable + pack,
		}}
	}
	_, err = tx.Exec(ctx, `INSERT INTO workspace_download_usage(workspace_id,usage_month,source_type,resource_id,object_key,bytes,monthly_bytes,traffic_pack_bytes,actor_user_id,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, in.WorkspaceID, month, in.SourceType, in.ResourceID, in.ObjectKey, in.Bytes, monthlyBytes, packBytes, in.ActorUserID, in.IdempotencyKey)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "record download usage", err)
	}
	if packBytes > 0 {
		_, err = tx.Exec(ctx, `UPDATE workspace_billing_accounts SET traffic_pack_balance_bytes=traffic_pack_balance_bytes-$2,updated_at=now() WHERE workspace_id=$1`, in.WorkspaceID, packBytes)
		if err != nil {
			return apperr.Wrap(apperr.KindInternal, "consume traffic pack", err)
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return apperr.Wrap(apperr.KindInternal, "commit download reservation", err)
	}
	return nil
}

func (s *Service) GrantProfessional(ctx context.Context, workspaceID, adminID uuid.UUID, in GrantProfessionalInput) (Summary, error) {
	in.SourceType = strings.TrimSpace(in.SourceType)
	in.ReferenceNo = strings.TrimSpace(in.ReferenceNo)
	in.Reason = strings.TrimSpace(in.Reason)
	if in.SourceType != "device_order" && in.SourceType != "service_contract" && in.SourceType != "manual_correction" {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "invalid grant source type")
	}
	if in.SourceType != "manual_correction" && in.ReferenceNo == "" {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "contract or order reference is required")
	}
	if len(in.Reason) < 5 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "grant reason must contain at least 5 characters")
	}
	if in.AmountCents < 0 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "amount must not be negative")
	}
	if in.SourceType == "device_order" {
		return s.grantPurchase(ctx, workspaceID, adminID, in)
	}
	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "begin billing transaction", err)
	}
	defer tx.Rollback(ctx)
	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `INSERT INTO workspace_billing_accounts(workspace_id) SELECT id FROM workspaces WHERE id=$1 ON CONFLICT DO NOTHING`, workspaceID)
	if err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "initialize billing account", err)
	}
	var currentStart, currentExpiry *time.Time
	err = tx.QueryRow(ctx, `SELECT professional_started_at,professional_expires_at FROM workspace_billing_accounts WHERE workspace_id=$1 FOR UPDATE`, workspaceID).Scan(&currentStart, &currentExpiry)
	if err != nil {
		return Summary{}, apperr.Wrap(apperr.KindNotFound, "workspace billing account not found", err)
	}
	start := now
	if in.StartsAt != nil {
		start = in.StartsAt.UTC()
	}
	if in.SourceType == "service_contract" && currentExpiry != nil && currentExpiry.After(now) && start.After(*currentExpiry) {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "当前合同尚未到期，请连续续费或在到期后登记新合同")
	}
	if in.SourceType != "manual_correction" && currentExpiry != nil && currentExpiry.After(start) {
		start = *currentExpiry
	}
	var end time.Time
	if in.EndsAt != nil {
		end = in.EndsAt.UTC()
		if in.SourceType != "manual_correction" && in.StartsAt == nil && currentExpiry != nil && currentExpiry.After(now) {
			duration := end.Sub(now)
			end = start.Add(duration)
		}
	} else {
		months := in.DurationMonths
		if months <= 0 {
			months = s.policy.ProfessionalDefaultMonths
		}
		end = start.AddDate(0, months, 0)
	}
	if !end.After(start) {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "grant end must be after start")
	}
	var ref any
	if in.ReferenceNo != "" {
		ref = in.ReferenceNo
	}
	_, err = tx.Exec(ctx, `INSERT INTO workspace_plan_grants(workspace_id,source_type,reference_no,amount_cents,starts_at,ends_at,reason,actor_admin_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, workspaceID, in.SourceType, ref, in.AmountCents, start, end, in.Reason, adminID)
	if err != nil {
		if strings.Contains(err.Error(), "workspace_plan_grants_reference_unique") {
			return Summary{}, apperr.New(apperr.KindConflict, "this contract or order has already granted professional access")
		}
		return Summary{}, apperr.Wrap(apperr.KindInternal, "record professional grant", err)
	}
	accountStart := start
	if in.SourceType != "manual_correction" && currentStart != nil && currentExpiry != nil && !currentExpiry.Before(start) && currentStart.Before(start) {
		accountStart = *currentStart
	}
	_, err = tx.Exec(ctx, `UPDATE workspace_billing_accounts SET professional_started_at=$2,professional_expires_at=$3,updated_at=now() WHERE workspace_id=$1`, workspaceID, accountStart, end)
	if err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "update professional entitlement", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "commit professional grant", err)
	}
	return s.Summary(ctx, workspaceID)
}

func (s *Service) AddTrafficPack(ctx context.Context, workspaceID, adminID uuid.UUID, in AddTrafficPackInput) (Summary, error) {
	in.ReferenceNo = strings.TrimSpace(in.ReferenceNo)
	in.Reason = strings.TrimSpace(in.Reason)
	if in.Bytes <= 0 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "traffic pack bytes must be positive")
	}
	if in.PriceCents < 0 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "price must not be negative")
	}
	if len(in.Reason) < 5 {
		return Summary{}, apperr.New(apperr.KindInvalidArgument, "reason must contain at least 5 characters")
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "begin traffic pack transaction", err)
	}
	defer tx.Rollback(ctx)
	if err = creditPack(ctx, tx, workspaceID, adminID, in); err != nil {
		return Summary{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return Summary{}, apperr.Wrap(apperr.KindInternal, "commit traffic pack", err)
	}
	return s.Summary(ctx, workspaceID)
}

func (s *Service) History(ctx context.Context, workspaceID uuid.UUID) (History, error) {
	result := History{Grants: []Grant{}, PlanGrants: []PlanGrant{}, TrafficPackGrants: []TrafficPackGrant{}}
	rows, err := s.db.Query(ctx, `SELECT id,kind,feature,value,starts_at,ends_at,amount_cents,reference_no,reason,revoked_at,revoke_reason FROM workspace_entitlement_grants WHERE workspace_id=$1 ORDER BY created_at DESC`, workspaceID)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "list entitlements", err)
	}
	for rows.Next() {
		var g Grant
		if err = rows.Scan(&g.ID, &g.Kind, &g.Feature, &g.Value, &g.StartsAt, &g.EndsAt, &g.Amount, &g.Reference, &g.Reason, &g.RevokedAt, &g.RevokeReason); err != nil {
			rows.Close()
			return result, err
		}
		result.Grants = append(result.Grants, g)
	}
	if err = rows.Err(); err != nil {
		return result, err
	}
	rows, err = s.db.Query(ctx, `SELECT id,workspace_id,source_type,reference_no,amount_cents,starts_at,ends_at,reason,actor_admin_id,created_at,device_counts,gifted_bytes FROM workspace_plan_grants WHERE workspace_id=$1 ORDER BY created_at DESC`, workspaceID)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "list plan grants", err)
	}
	for rows.Next() {
		var x PlanGrant
		if err = rows.Scan(&x.ID, &x.WorkspaceID, &x.SourceType, &x.ReferenceNo, &x.AmountCents, &x.StartsAt, &x.EndsAt, &x.Reason, &x.ActorAdminID, &x.CreatedAt, &x.DeviceCounts, &x.GiftedBytes); err != nil {
			rows.Close()
			return result, err
		}
		result.PlanGrants = append(result.PlanGrants, x)
	}
	rows.Close()
	rows, err = s.db.Query(ctx, `SELECT id,workspace_id,bytes,price_cents,reference_no,reason,actor_admin_id,created_at FROM workspace_traffic_pack_grants WHERE workspace_id=$1 ORDER BY created_at DESC`, workspaceID)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "list traffic pack grants", err)
	}
	for rows.Next() {
		var x TrafficPackGrant
		if err = rows.Scan(&x.ID, &x.WorkspaceID, &x.Bytes, &x.PriceCents, &x.ReferenceNo, &x.Reason, &x.ActorAdminID, &x.CreatedAt); err != nil {
			rows.Close()
			return result, err
		}
		result.TrafficPackGrants = append(result.TrafficPackGrants, x)
	}
	rows.Close()
	return result, nil
}

func (s *Service) AdminRiskWorkspaces(ctx context.Context, filter string) ([]RiskWorkspace, error) {
	ctx, err := s.policyContext(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	rows, err := s.db.Query(ctx, `SELECT w.id,w.name,a.professional_started_at,a.professional_expires_at,
		COALESCE(a.traffic_pack_balance_bytes,0),COALESCE(sum(u.monthly_bytes),0),w.is_demo_workspace,`+giftExpiry+`,`+activeRights+`
		FROM workspaces w LEFT JOIN workspace_billing_accounts a ON a.workspace_id=w.id
		LEFT JOIN workspace_download_usage u ON u.workspace_id=w.id AND u.usage_month=$1
		GROUP BY w.id,w.name,a.professional_started_at,a.professional_expires_at,a.traffic_pack_balance_bytes ORDER BY w.name`, monthStart(now))
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list billing workspaces", err)
	}
	defer rows.Close()
	result := []RiskWorkspace{}
	for rows.Next() {
		var id uuid.UUID
		var name string
		var started, expires, gift *time.Time
		var pack, used int64
		var demo bool
		var grants Rights
		if err = rows.Scan(&id, &name, &started, &expires, &pack, &used, &demo, &gift, &grants); err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "scan billing workspace", err)
		}
		summary := s.resolvePlan(id, started, expires, gift, pack, used, now, ctx, grants, demo)
		risks := []string{}
		if summary.ProfessionalExpiresAt != nil && !summary.ProfessionalExpiresAt.After(now) {
			risks = append(risks, "professional_expired")
		} else if summary.DaysUntilExpiry != nil && len(s.policy.ExpiryNoticeDays) > 0 && *summary.DaysUntilExpiry <= s.policy.ExpiryNoticeDays[0] {
			risks = append(risks, "professional_expiring")
		}
		if summary.WarningLevel > 0 {
			risks = append(risks, "download_usage_warning")
		}
		if len(risks) == 0 && filter != "all" {
			continue
		}
		if filter != "" && filter != "all" {
			matched := false
			for _, risk := range risks {
				if risk == filter {
					matched = true
				}
			}
			if !matched {
				continue
			}
		}
		result = append(result, RiskWorkspace{WorkspaceID: id, WorkspaceName: name, Summary: summary, Risks: risks})
	}
	return result, rows.Err()
}

func (s *Service) SetSettings(settings *systemsettings.Service, enabled bool) {
	s.settings = settings
	s.enabled = enabled
}
func (s *Service) Enabled(ctx context.Context) bool {
	fallback := 0
	if s.enabled {
		fallback = 1
	}
	return systemsettings.Int(ctx, "billing_enabled", fallback) == 1
}
func (s *Service) policyContext(ctx context.Context) (context.Context, error) {
	if s.settings != nil && !systemsettings.HasSnapshot(ctx) {
		return s.settings.Context(ctx)
	}
	return ctx, nil
}
func (s *Service) monthlyLimit(ctx context.Context) int64 {
	gb := systemsettings.Int(ctx, "monthly_download_gb", -1)
	if gb < 0 {
		return s.policy.MonthlyDownloadLimitBytes
	}
	return int64(gb) * 1024 * 1024 * 1024
}
