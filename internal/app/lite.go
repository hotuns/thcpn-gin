package app

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/httpx"
)

func liteDisabled(c *gin.Context) {
	httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "this feature is disabled in lite deployment"))
}

func liteGate(lite bool, next gin.HandlerFunc) gin.HandlerFunc {
	if lite {
		return liteDisabled
	}
	return next
}

// autoAssignUnassignedDevices assigns any newly created or synced devices without a workspace
// to the single default workspace in onprem-lite deployments.
func autoAssignUnassignedDevices(ctx context.Context, pool *pgxpool.Pool, workspaceID uuid.UUID) {
	if pool == nil || workspaceID == uuid.Nil {
		return
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = $1 AND status = 'active')`, workspaceID).Scan(&exists); err != nil || !exists {
		return
	}
	// Only first assignment is automatic. Never undo an explicit unassignment or
	// return; nodes inherit their gateway's assignment.
	if _, err := tx.Exec(ctx, `INSERT INTO device_assignments (device_id, workspace_id, status, assigned_by_type)
		SELECT d.id, $1, 'active', 'system' FROM devices d
		WHERE d.status='active' AND d.lifecycle_status<>'retired' AND d.device_type<>'gateway_node'
		AND NOT EXISTS (SELECT FROM device_assignments a WHERE a.device_id=d.id)
		AND NOT EXISTS (SELECT FROM device_returns r WHERE r.device_id=d.id)
		ORDER BY d.id FOR UPDATE OF d SKIP LOCKED
		ON CONFLICT (device_id) WHERE status='active' DO NOTHING`, workspaceID); err != nil {
		return
	}
	_ = tx.Commit(ctx)
}

func liteAutoAssignMiddleware(pool *pgxpool.Pool, workspaceID uuid.UUID) gin.HandlerFunc {
	if pool == nil || workspaceID == uuid.Nil {
		return func(c *gin.Context) { c.Next() }
	}
	return func(c *gin.Context) {
		c.Next()
		if c.Writer.Status() >= 200 && c.Writer.Status() < 400 {
			autoAssignUnassignedDevices(c.Request.Context(), pool, workspaceID)
		}
	}
}
