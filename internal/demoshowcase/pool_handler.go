package demoshowcase

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"thcpn-gin/internal/adminauth"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
)

// AdminPool and MyDevices are registered under separate authenticated groups.
// Never choose the administrative view from a query parameter.
func (h *Handler) AdminPool(c *gin.Context) {
	actor, ok := adminauth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "system administrator required"))
		return
	}
	h.pool(c, true, actor.UserID, uuid.Nil)
}

func (h *Handler) AdminPoolSelection(c *gin.Context) {
	actor, ok := adminauth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "system administrator required"))
		return
	}
	userID, ok := parseUserID(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	if c.Request.Method == http.MethodGet {
		summary, err := h.service.poolSummary(ctx, userID)
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		c.JSON(http.StatusOK, summary)
		return
	}
	entry := audit.FromRequest(c, audit.RecordInput{
		ActorType: audit.ActorSystemAdmin, ActorAdminID: audit.UserActorID(actor.UserID),
		Action: "demo_device.select_pool", ResourceType: "user", ResourceID: audit.ResourceID(userID),
	})
	result, err := h.service.selectPool(ctx, userID, entry)
	if err != nil {
		entry.Result = audit.ResultFailure
		entry.Reason = "全选公共设备池失败"
		_, _ = h.audit.Record(ctx, entry)
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) MyDevices(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok || !actor.IsDemo {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "demo account required"))
		return
	}
	workspaceID, err := uuid.Parse(c.Param("workspace_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid workspace_id"))
		return
	}
	h.pool(c, false, actor.UserID, workspaceID)
}

func (h *Handler) pool(c *gin.Context, admin bool, actorID, workspaceID uuid.UUID) {
	ctx := c.Request.Context()
	if c.Request.Method == http.MethodGet {
		limit, _ := strconv.Atoi(c.Query("limit"))
		if limit <= 0 || limit > 100 {
			limit = 20
		}
		offset, _ := strconv.Atoi(c.Query("offset"))
		if offset < 0 {
			offset = 0
		}
		scope := c.DefaultQuery("scope", "all")
		if scope != "all" && scope != "pool" && (admin || (scope != "selected" && scope != "available")) {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid demo catalog scope"))
			return
		}
		items, total, err := h.service.catalog(ctx, admin, actorID, workspaceID, catalogFilter{query: c.Query("q"), scope: scope, limit: limit, offset: offset})
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "limit": limit, "offset": offset})
		return
	}
	id, err := uuid.Parse(c.Param("device_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid device_id"))
		return
	}
	entry := audit.RecordInput{ActorType: audit.ActorUser, ActorID: audit.UserActorID(actorID), WorkspaceID: audit.WorkspaceID(workspaceID)}
	if admin {
		entry = audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: audit.UserActorID(actorID)}
	}
	if err = h.service.changePool(ctx, admin, c.Request.Method == http.MethodPut, actorID, workspaceID, id, audit.FromRequest(c, entry)); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
