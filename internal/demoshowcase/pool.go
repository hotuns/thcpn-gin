package demoshowcase

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/db/sqlc"
)

// Only administrators see customer organization names and the aggregate
// selection count. A salesperson can see only their own selection and alias.
type PoolDevice struct {
	ID             uuid.UUID `json:"id"`
	Name           string    `json:"name"`
	AssetNo        string    `json:"asset_no"`
	DeviceType     string    `json:"device_type"`
	Status         string    `json:"status"`
	InPool         bool      `json:"in_pool"`
	Selected       bool      `json:"selected"`
	FromPool       bool      `json:"from_pool"`
	DemoName       string    `json:"demo_name,omitempty"`
	SelectionCount *int      `json:"selection_count,omitempty"`
	WorkspaceName  string    `json:"source_workspace_name,omitempty"`
}

type catalogFilter struct {
	query, scope  string
	limit, offset int
}

func (s *Service) requireOwner(ctx context.Context, userID, workspaceID uuid.UUID) error {
	allowed, err := sqlc.New(s.db).IsDemoWorkspaceOwner(ctx, sqlc.IsDemoWorkspaceOwnerParams{UserID: userID, WorkspaceID: workspaceID})
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "check demo workspace owner", err)
	}
	if !allowed {
		return apperr.New(apperr.KindPermissionDenied, "only the active demo workspace owner can select demo devices")
	}
	return nil
}

func (s *Service) catalog(ctx context.Context, admin bool, userID, workspaceID uuid.UUID, f catalogFilter) ([]PoolDevice, int, error) {
	if !admin {
		if err := s.requireOwner(ctx, userID, workspaceID); err != nil {
			return nil, 0, err
		}
	}
	const from = ` FROM devices d
        LEFT JOIN demo_device_pool pool ON pool.device_id=d.id
        LEFT JOIN demo_showcase_devices x ON x.device_id=d.id AND x.user_id=$1 AND x.workspace_id=$2
        WHERE ($3 OR pool.device_id IS NOT NULL OR x.device_id IS NOT NULL)
        AND ($4='all' OR ($4='pool' AND pool.device_id IS NOT NULL)
            OR ($4='available' AND pool.device_id IS NOT NULL AND x.device_id IS NULL)
            OR ($4='selected' AND x.device_id IS NOT NULL))
        AND ($5='' OR d.name ILIKE '%'||$5||'%' OR d.asset_no ILIKE '%'||$5||'%' OR x.demo_name ILIKE '%'||$5||'%')`
	args := []any{userID, workspaceID, admin, f.scope, strings.TrimSpace(f.query)}
	var total int
	if err := s.db.QueryRow(ctx, "SELECT count(*)"+from, args...).Scan(&total); err != nil {
		return nil, 0, apperr.Wrap(apperr.KindInternal, "count demo device catalog", err)
	}
	rows, err := s.db.Query(ctx, `SELECT d.id,d.name,COALESCE(d.asset_no,''),d.device_type,d.status,
        pool.device_id IS NOT NULL, x.device_id IS NOT NULL, x.pool_device_id IS NOT NULL, COALESCE(x.demo_name,''),
        CASE WHEN $3 THEN (SELECT count(*) FROM demo_showcase_devices r WHERE r.pool_device_id=d.id) END,
        COALESCE(CASE WHEN $3 THEN (SELECT w.name FROM device_assignments a JOIN workspaces w ON w.id=a.workspace_id
            WHERE a.device_id=d.id AND a.status='active' LIMIT 1) END,'')`+from+
		` ORDER BY x.device_id IS NOT NULL DESC, pool.device_id IS NOT NULL DESC, d.name, d.id LIMIT $6 OFFSET $7`,
		append(args, f.limit, f.offset)...)
	if err != nil {
		return nil, 0, apperr.Wrap(apperr.KindInternal, "list demo device catalog", err)
	}
	defer rows.Close()
	items := []PoolDevice{}
	for rows.Next() {
		var v PoolDevice
		if err := rows.Scan(&v.ID, &v.Name, &v.AssetNo, &v.DeviceType, &v.Status, &v.InPool, &v.Selected, &v.FromPool, &v.DemoName, &v.SelectionCount, &v.WorkspaceName); err != nil {
			return nil, 0, err
		}
		items = append(items, v)
	}
	return items, total, rows.Err()
}

type poolSummary struct {
	Total    int `json:"total"`
	Selected int `json:"selected"`
}

type poolSelectionResult struct {
	Total int `json:"total"`
	Added int `json:"added"`
}

func (s *Service) poolSummary(ctx context.Context, userID uuid.UUID) (poolSummary, error) {
	var result poolSummary
	account, err := s.Get(ctx, userID)
	if err != nil {
		return result, err
	}
	// Already selected includes private assignments that happen to be in the pool.
	err = s.db.QueryRow(ctx, `
		SELECT count(*), count(x.device_id)
		FROM demo_device_pool p
		LEFT JOIN demo_showcase_devices x ON x.workspace_id=$1 AND x.device_id=p.device_id`,
		account.WorkspaceID).Scan(&result.Total, &result.Selected)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "count demo pool selections", err)
	}
	return result, nil
}

func (s *Service) selectPool(ctx context.Context, userID uuid.UUID, entry audit.RecordInput) (poolSelectionResult, error) {
	var result poolSelectionResult
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return result, err
	}
	defer tx.Rollback(ctx)

	var workspaceID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT w.id FROM users u JOIN workspaces w ON w.owner_user_id=u.id
		WHERE u.id=$1 AND u.is_demo AND w.is_demo_workspace
		FOR SHARE OF u,w`, userID).Scan(&workspaceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, apperr.New(apperr.KindNotFound, "demo account not found")
	}
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "resolve demo workspace", err)
	}

	// Inherit the pool's approver; the operator is recorded in the audit log.
	// Use one snapshot across all pages. Lock approvals in a stable order so a
	// concurrent withdrawal either wins first or cascades to the new reference.
	err = tx.QueryRow(ctx, `
		WITH available AS (
			SELECT device_id, added_by FROM demo_device_pool ORDER BY device_id FOR KEY SHARE
		), added AS (
			INSERT INTO demo_showcase_devices(user_id, workspace_id, device_id, added_by, pool_device_id)
			SELECT $1, $2, device_id, added_by, device_id FROM available
			ON CONFLICT (workspace_id, device_id) DO NOTHING
			RETURNING device_id
		)
		SELECT (SELECT count(*) FROM available), count(*) FROM added`,
		userID, workspaceID).Scan(&result.Total, &result.Added)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "select demo device pool", err)
	}
	entry.WorkspaceID = audit.WorkspaceID(workspaceID)
	entry.Result = audit.ResultSuccess
	entry.Reason = fmt.Sprintf("全选公共设备池，共 %d 台，新增 %d 台", result.Total, result.Added)
	if _, err = audit.RecordTx(ctx, tx, entry); err != nil {
		return poolSelectionResult{}, err
	}
	return result, tx.Commit(ctx)
}

func (s *Service) changePool(ctx context.Context, admin, add bool, actorID, workspaceID, deviceID uuid.UUID, entry audit.RecordInput) error {
	if !admin {
		if err := s.requireOwner(ctx, actorID, workspaceID); err != nil {
			return err
		}
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var statement string
	args := []any{deviceID}
	switch {
	case admin && add:
		entry.Action = "demo_pool.add"
		statement = `INSERT INTO demo_device_pool(device_id,added_by) SELECT id,$2 FROM devices WHERE id=$1 ON CONFLICT DO NOTHING`
		args = append(args, actorID)
	case admin:
		entry.Action = "demo_pool.withdraw"
		statement = `DELETE FROM demo_device_pool WHERE device_id=$1`
	case add:
		entry.Action = "demo_device.select"
		statement = `INSERT INTO demo_showcase_devices(user_id,workspace_id,device_id,added_by,pool_device_id)
            SELECT $2,$3,device_id,added_by,device_id FROM demo_device_pool WHERE device_id=$1 FOR KEY SHARE
            ON CONFLICT(workspace_id,device_id) DO NOTHING`
		args = append(args, actorID, workspaceID)
	default:
		entry.Action = "demo_device.remove"
		statement = `DELETE FROM demo_showcase_devices WHERE device_id=$1 AND user_id=$2 AND workspace_id=$3`
		args = append(args, actorID, workspaceID)
	}
	tag, err := tx.Exec(ctx, statement, args...)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "change demo device selection", err)
	}
	if tag.RowsAffected() == 0 {
		return apperr.New(apperr.KindConflict, "设备不可选或选择状态已变化，请刷新后重试")
	}
	entry.ResourceType = "device"
	entry.ResourceID = audit.ResourceID(deviceID)
	entry.Result = audit.ResultSuccess
	if _, err = audit.RecordTx(ctx, tx, entry); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
