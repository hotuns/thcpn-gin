package openapiaccess

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/billing"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/standardmetric"
	"thcpn-gin/internal/systemsettings"
)

type Service struct {
	db      *pgxpool.Pool
	billing *billing.Service
	mu      sync.Mutex
	windows map[uuid.UUID]rateWindow
}
type rateWindow struct {
	minute time.Time
	count  int
}
type APIKey struct {
	ID                uuid.UUID  `json:"id"`
	WorkspaceID       uuid.UUID  `json:"workspace_id"`
	Name              string     `json:"name"`
	KeyPrefix         string     `json:"key_prefix"`
	CreatedBy         uuid.UUID  `json:"created_by"`
	ExpiresAt         *time.Time `json:"expires_at,omitempty"`
	LastUsedAt        *time.Time `json:"last_used_at,omitempty"`
	RevokedAt         *time.Time `json:"revoked_at,omitempty"`
	CreatedAt         time.Time  `json:"created_at"`
	RequestsThisMonth int64      `json:"requests_this_month"`
}
type CreatedAPIKey struct {
	APIKey
	Secret string `json:"secret"`
}

type OpenDevice struct {
	ID              uuid.UUID  `json:"id"`
	Name            string     `json:"name"`
	AssetNo         string     `json:"asset_no"`
	SerialNo        string     `json:"serial_no"`
	DeviceType      string     `json:"device_type"`
	Status          string     `json:"status"`
	LifecycleStatus string     `json:"lifecycle_status"`
	ProjectID       *uuid.UUID `json:"project_id,omitempty"`
	SiteID          *uuid.UUID `json:"site_id,omitempty"`
}

type OpenDataStream struct {
	Observation *standardmetric.Observation `json:"observation,omitempty"`
	Purpose     string                      `json:"purpose"`
	ID          uuid.UUID                   `json:"id"`
	DeviceID    uuid.UUID                   `json:"device_id"`
	Code        string                      `json:"code"`
	Name        string                      `json:"name"`
	Type        string                      `json:"type"`
	Unit        *string                     `json:"unit,omitempty"`
	Status      string                      `json:"status"`
}

func NewService(db *pgxpool.Pool, billingService *billing.Service) *Service {
	if billingService == nil {
		billingService = billing.NewService(db, billing.Policy{})
	}
	return &Service{db: db, billing: billingService, windows: map[uuid.UUID]rateWindow{}}
}
func hashSecret(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

func (s *Service) apiRights(ctx context.Context, workspaceID uuid.UUID) (billing.Rights, error) {
	rights, err := s.billing.Effective(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	if rights["api_read"] != 1 {
		return nil, apperr.New(apperr.KindPermissionDenied, "当前组织未开通开放 API 或授权已到期")
	}
	return rights, nil
}

func (s *Service) Create(ctx context.Context, workspaceID, userID uuid.UUID, name string, expiresAt *time.Time) (CreatedAPIKey, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return CreatedAPIKey{}, apperr.New(apperr.KindInvalidArgument, "api key name is required")
	}
	if len([]rune(name)) > systemsettings.Int(ctx, "api_key_name", 100) {
		return CreatedAPIKey{}, apperr.LimitExceeded("api_key_name", int64(systemsettings.Int(ctx, "api_key_name", 100)), int64(len([]rune(name))), "characters")
	}
	if expiresAt != nil && !expiresAt.After(time.Now().UTC()) {
		return CreatedAPIKey{}, apperr.New(apperr.KindInvalidArgument, "expires_at must be in the future")
	}
	rights, err := s.apiRights(ctx, workspaceID)
	if err != nil {
		return CreatedAPIKey{}, err
	}
	maxKeys := rights["api_keys"]
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		return CreatedAPIKey{}, apperr.Wrap(apperr.KindInternal, "generate api key", err)
	}
	secret := "thcpn_" + base64.RawURLEncoding.EncodeToString(random)
	prefix := secret[:14]
	var item APIKey
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return CreatedAPIKey{}, err
	}
	defer tx.Rollback(ctx)
	if maxKeys > 0 {
		if _, err = tx.Exec(ctx, `SELECT id FROM workspaces WHERE id=$1 FOR UPDATE`, workspaceID); err != nil {
			return CreatedAPIKey{}, err
		}
		var count int
		if err = tx.QueryRow(ctx, `SELECT count(*) FROM workspace_api_keys WHERE workspace_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())`, workspaceID).Scan(&count); err != nil {
			return CreatedAPIKey{}, err
		}
		if count >= maxKeys {
			return CreatedAPIKey{}, apperr.New(apperr.KindConflict, fmt.Sprintf("当前组织最多可用 %d 个 API 密钥", maxKeys))
		}
	}
	err = tx.QueryRow(ctx, `INSERT INTO workspace_api_keys(workspace_id,name,key_prefix,secret_hash,created_by,expires_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,workspace_id,name,key_prefix,created_by,expires_at,last_used_at,revoked_at,created_at`, workspaceID, name, prefix, hashSecret(secret), userID, expiresAt).Scan(&item.ID, &item.WorkspaceID, &item.Name, &item.KeyPrefix, &item.CreatedBy, &item.ExpiresAt, &item.LastUsedAt, &item.RevokedAt, &item.CreatedAt)
	if err != nil {
		return CreatedAPIKey{}, apperr.Wrap(apperr.KindInternal, "create api key", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return CreatedAPIKey{}, err
	}
	return CreatedAPIKey{APIKey: item, Secret: secret}, nil
}

type KeyPage struct {
	WorkspaceID       uuid.UUID             `json:"workspace_id"`
	Access            billing.OpenAPIAccess `json:"access"`
	Items             []APIKey              `json:"items"`
	Page              int                   `json:"page"`
	PageSize          int                   `json:"page_size"`
	Total             int                   `json:"total"`
	ActiveCount       int                   `json:"active_count"`
	RequestsThisMonth int64                 `json:"requests_this_month"`
	NextKeyExpiry     *time.Time            `json:"next_key_expiry,omitempty"`
}

// Managers can review usage and revoke keys even after access expires.
// Select only public fields. The totals and page come from the same snapshot.
func (s *Service) List(ctx context.Context, workspaceID uuid.UUID, page, pageSize int) (KeyPage, error) {
	access, err := s.billing.OpenAPIAccess(ctx, workspaceID)
	if err != nil {
		return KeyPage{}, err
	}
	result := KeyPage{WorkspaceID: workspaceID, Access: access, Page: page, PageSize: pageSize}
	err = s.db.QueryRow(ctx, `WITH scoped AS (
		SELECT k.id,k.workspace_id,k.name,k.key_prefix,k.created_by,k.expires_at,k.last_used_at,k.revoked_at,k.created_at,
			COALESCE((SELECT sum(u.request_count) FROM workspace_api_usage_daily u
			 WHERE u.api_key_id=k.id AND u.usage_date>=date_trunc('month',CURRENT_DATE)::date),0)::bigint AS requests_this_month
		FROM workspace_api_keys k WHERE k.workspace_id=$1
	), page_items AS (
		SELECT * FROM scoped ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3
	)
	SELECT count(*), count(*) FILTER (WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())),
		COALESCE(sum(requests_this_month),0)::bigint,min(expires_at) FILTER (WHERE revoked_at IS NULL AND expires_at>now()),
		COALESCE((SELECT jsonb_agg(p ORDER BY p.created_at DESC,p.id DESC) FROM page_items p),'[]'::jsonb)
	FROM scoped`, workspaceID, pageSize, (page-1)*pageSize).Scan(&result.Total, &result.ActiveCount, &result.RequestsThisMonth, &result.NextKeyExpiry, &result.Items)
	if err != nil {
		return KeyPage{}, apperr.Wrap(apperr.KindInternal, "list api keys", err)
	}
	return result, nil
}

func (s *Service) Revoke(ctx context.Context, workspaceID, keyID uuid.UUID) error {
	tag, err := s.db.Exec(ctx, `UPDATE workspace_api_keys SET revoked_at=COALESCE(revoked_at,now()),updated_at=now() WHERE id=$1 AND workspace_id=$2`, keyID, workspaceID)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "revoke api key", err)
	}
	if tag.RowsAffected() == 0 {
		return apperr.New(apperr.KindNotFound, "api key not found")
	}
	return nil
}
func (s *Service) Authenticate(ctx context.Context, secret string) (APIKey, error) {
	secret = strings.TrimSpace(secret)
	if !strings.HasPrefix(secret, "thcpn_") {
		return APIKey{}, apperr.New(apperr.KindUnauthorized, "invalid api key")
	}
	var item APIKey
	err := s.db.QueryRow(ctx, `SELECT id,workspace_id,name,key_prefix,created_by,expires_at,last_used_at,revoked_at,created_at FROM workspace_api_keys WHERE secret_hash=$1`, hashSecret(secret)).Scan(&item.ID, &item.WorkspaceID, &item.Name, &item.KeyPrefix, &item.CreatedBy, &item.ExpiresAt, &item.LastUsedAt, &item.RevokedAt, &item.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return APIKey{}, apperr.New(apperr.KindUnauthorized, "invalid api key")
	}
	if err != nil {
		return APIKey{}, apperr.Wrap(apperr.KindInternal, "authenticate api key", err)
	}
	now := time.Now().UTC()
	if item.RevokedAt != nil || (item.ExpiresAt != nil && !item.ExpiresAt.After(now)) {
		return APIKey{}, apperr.New(apperr.KindUnauthorized, "api key is inactive")
	}
	rights, err := s.apiRights(ctx, item.WorkspaceID)
	if err != nil {
		return APIKey{}, err
	}
	rate := rights["api_per_minute"]
	if !s.allow(item.ID, now, rate) {
		return APIKey{}, apperr.New(apperr.KindRateLimited, fmt.Sprintf("每个 API 密钥每分钟最多调用 %d 次，请稍后重试", rate))
	}
	_, _ = s.db.Exec(ctx, `UPDATE workspace_api_keys SET last_used_at=now(),updated_at=now() WHERE id=$1`, item.ID)
	_, _ = s.db.Exec(ctx, `INSERT INTO workspace_api_usage_daily(api_key_id,usage_date,request_count,last_used_at) VALUES($1,CURRENT_DATE,1,now()) ON CONFLICT(api_key_id,usage_date) DO UPDATE SET request_count=workspace_api_usage_daily.request_count+1,last_used_at=now()`, item.ID)
	return item, nil
}
func (s *Service) allow(id uuid.UUID, now time.Time, rate int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	minute := now.Truncate(time.Minute)
	current := s.windows[id]
	if !current.minute.Equal(minute) {
		current = rateWindow{minute: minute}
	}
	if current.count >= rate {
		return false
	}
	current.count++
	s.windows[id] = current
	return true
}
func (s *Service) DeviceBelongsToWorkspace(ctx context.Context, deviceID, workspaceID uuid.UUID) error {
	assignment, err := sqlc.New(s.db).GetActiveDeviceAssignment(ctx, deviceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.New(apperr.KindNotFound, "device not found")
	}
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "check api device scope", err)
	}
	if assignment.WorkspaceID != workspaceID || assignment.UnassignedAt.Valid {
		return apperr.New(apperr.KindNotFound, "device not found")
	}
	return nil
}

func (s *Service) ListDevices(ctx context.Context, workspaceID uuid.UUID, deviceType, status string) ([]OpenDevice, error) {
	rows, err := s.db.Query(ctx, `SELECT d.id,d.name,COALESCE(d.asset_no,''),d.serial_no,d.device_type,d.status,d.lifecycle_status,da.project_id,da.site_id
		FROM device_assignments da JOIN devices d ON d.id=da.device_id
		WHERE da.workspace_id=$1 AND da.status='active' AND da.unassigned_at IS NULL AND ($2='' OR d.device_type=$2) AND ($3='' OR d.status=$3)
		ORDER BY d.name,d.asset_no,d.id LIMIT 500`, workspaceID, strings.TrimSpace(deviceType), strings.TrimSpace(status))
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list open api devices", err)
	}
	defer rows.Close()
	items := []OpenDevice{}
	for rows.Next() {
		var item OpenDevice
		if err = rows.Scan(&item.ID, &item.Name, &item.AssetNo, &item.SerialNo, &item.DeviceType, &item.Status, &item.LifecycleStatus, &item.ProjectID, &item.SiteID); err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "scan open api device", err)
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Service) GetDevice(ctx context.Context, workspaceID, deviceID uuid.UUID) (OpenDevice, error) {
	var item OpenDevice
	err := s.db.QueryRow(ctx, `SELECT d.id,d.name,COALESCE(d.asset_no,''),d.serial_no,d.device_type,d.status,d.lifecycle_status,da.project_id,da.site_id
		FROM devices d LEFT JOIN device_relations r ON r.child_device_id=d.id AND r.relation_type='gateway_node' AND r.status='active'
		JOIN device_assignments da ON da.device_id=COALESCE(r.parent_device_id,d.id) WHERE da.workspace_id=$1 AND d.id=$2 AND da.status='active' AND da.unassigned_at IS NULL`, workspaceID, deviceID).
		Scan(&item.ID, &item.Name, &item.AssetNo, &item.SerialNo, &item.DeviceType, &item.Status, &item.LifecycleStatus, &item.ProjectID, &item.SiteID)
	if errors.Is(err, pgx.ErrNoRows) {
		return item, apperr.New(apperr.KindNotFound, "device not found")
	}
	if err != nil {
		return item, apperr.Wrap(apperr.KindInternal, "get open api device", err)
	}
	return item, nil
}

func (s *Service) ListDataStreams(ctx context.Context, workspaceID, deviceID uuid.UUID) ([]OpenDataStream, error) {
	if err := s.DeviceBelongsToWorkspace(ctx, deviceID, workspaceID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(ctx, `SELECT id,device_id,code,name,type,unit,status,purpose FROM data_streams WHERE device_id=$1 AND status='active' ORDER BY type,name,code`, deviceID)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list open api data streams", err)
	}
	defer rows.Close()
	items := []OpenDataStream{}
	var ids []uuid.UUID
	for rows.Next() {
		var item OpenDataStream
		if err = rows.Scan(&item.ID, &item.DeviceID, &item.Code, &item.Name, &item.Type, &item.Unit, &item.Status, &item.Purpose); err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "scan open api data stream", err)
		}
		if item.Type == "telemetry" && item.Purpose == "measurement" {
			ids = append(ids, item.ID)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	details, err := standardmetric.Lookup(ctx, s.db, ids)
	if err != nil {
		return nil, err
	}
	for i := range items {
		items[i].Observation = details[items[i].ID]
	}
	return items, nil
}
