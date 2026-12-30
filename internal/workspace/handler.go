package workspace

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/permission"
)

type Handler struct {
	service *Service
	audit   *audit.Service
	checker *permission.Checker
}

type createWorkspaceRequest struct {
	Name             string `json:"name"`
	OrganizationType string `json:"organization_type"`
}

type updateWorkspaceNameRequest struct {
	Name string `json:"name"`
}

type workspaceStatusRequest struct {
	Status      string `json:"status"`
	ConfirmText string `json:"confirm_text"`
}

type transferOwnerRequest struct {
	OwnerUserID string `json:"owner_user_id"`
	ConfirmText string `json:"confirm_text"`
}

func NewHandler(service *Service, auditServices ...*audit.Service) *Handler {
	var auditService *audit.Service
	if len(auditServices) > 0 {
		auditService = auditServices[0]
	}
	return &Handler{service: service, audit: auditService}
}

func NewHandlerWithChecker(service *Service, checker *permission.Checker, auditServices ...*audit.Service) *Handler {
	h := NewHandler(service, auditServices...)
	h.checker = checker
	return h
}

func (h *Handler) List(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return
	}

	items, err := h.service.ListForUser(c.Request.Context(), actor.UserID)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"items": items,
	})
}

func (h *Handler) UpdateName(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return
	}
	workspaceID, ok := parseUUIDParam(c, "workspace_id")
	if !ok {
		return
	}
	if actor.IsSystemAdmin { /* system admins use the governance endpoints */
	} else if h.checker == nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInternal, "permission checker is not configured"))
		return
	} else {
		decision, err := h.checker.Can(c.Request.Context(), permission.Actor{UserID: actor.UserID}, "workspace.manage", permission.ResourceRef{Type: "workspace", ID: workspaceID})
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		if !decision.Allowed {
			httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "permission denied"))
			return
		}
	}
	var req updateWorkspaceNameRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	result, err := h.service.UpdateName(c.Request.Context(), UpdateNameInput{WorkspaceID: workspaceID, UserID: actor.UserID, Name: req.Name})
	if err != nil {
		if !h.record(c, audit.RecordInput{WorkspaceID: audit.WorkspaceID(workspaceID), ActorType: audit.ActorUser, ActorID: audit.UserActorID(actor.UserID), Action: "workspace.name.update", ResourceType: "workspace", ResourceID: audit.ResourceID(workspaceID), Result: audit.ResultFailure, Reason: apperr.MessageOf(err)}) {
			return
		}
		httpx.WriteAppError(c, err)
		return
	}
	if !h.record(c, audit.RecordInput{WorkspaceID: audit.WorkspaceID(workspaceID), ActorType: audit.ActorUser, ActorID: audit.UserActorID(actor.UserID), Action: "workspace.name.update", ResourceType: "workspace", ResourceID: audit.ResourceID(workspaceID), Result: audit.ResultSuccess}) {
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminList(c *gin.Context) {
	result, err := h.service.AdminListGovernance(c.Request.Context(), GovernanceListInput{
		Search:           c.Query("q"),
		WorkspaceType:    c.Query("type"),
		OrganizationType: c.Query("organization_type"),
		Status:           c.Query("status"),
		Risk:             c.Query("risk"),
		Sort:             c.Query("sort"),
		Order:            c.Query("order"),
		Page:             parsePositiveInt(c.Query("page"), 1),
		PageSize:         parsePositiveInt(c.Query("page_size"), 20),
	})
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminGet(c *gin.Context) {
	workspaceID, ok := parseUUIDParam(c, "workspace_id")
	if !ok {
		return
	}
	item, err := h.service.AdminGetGovernance(c.Request.Context(), workspaceID)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, item)
}

func (h *Handler) AdminUpdateStatus(c *gin.Context) {
	workspaceID, ok := parseUUIDParam(c, "workspace_id")
	if !ok {
		return
	}
	var req workspaceStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	if req.ConfirmText != "确认" {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "confirmation text is required"))
		return
	}
	item, err := h.service.AdminUpdateStatus(c.Request.Context(), workspaceID, req.Status)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if !h.record(c, audit.RecordInput{WorkspaceID: audit.WorkspaceID(workspaceID), Action: "workspace.status.update", ResourceType: "workspace", ResourceID: audit.ResourceID(workspaceID), Result: audit.ResultSuccess}) {
		return
	}
	c.JSON(http.StatusOK, item)
}

func (h *Handler) AdminTransferOwner(c *gin.Context) {
	workspaceID, ok := parseUUIDParam(c, "workspace_id")
	if !ok {
		return
	}
	var req transferOwnerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	if req.ConfirmText != "转移 Owner" {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "confirmation text is required"))
		return
	}
	targetID, err := uuid.Parse(req.OwnerUserID)
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid owner_user_id"))
		return
	}
	item, err := h.service.AdminTransferOwner(c.Request.Context(), workspaceID, targetID)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if !h.record(c, audit.RecordInput{WorkspaceID: audit.WorkspaceID(workspaceID), Action: "workspace.owner.transfer", ResourceType: "workspace", ResourceID: audit.ResourceID(workspaceID), Result: audit.ResultSuccess}) {
		return
	}
	c.JSON(http.StatusOK, item)
}

func (h *Handler) TenantManagedOperation(c *gin.Context) {
	httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "creation is managed by the Workspace owner in the user platform"))
}

func (h *Handler) RequireAdminReason() gin.HandlerFunc {
	return func(c *gin.Context) {
		actor, ok := auth.ActorFromContext(c)
		if !ok || !actor.IsSystemAdmin {
			httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing system administrator"))
			c.Abort()
			return
		}
		reason, err := readAdminReason(c)
		if err != nil {
			httpx.WriteAppError(c, err)
			c.Abort()
			return
		}
		c.Set("admin_operation_reason", reason)
		c.Next()
	}
}

// These routes share their business handlers with other callers. Read only the
// reason here, then replay the same JSON for the handler's normal binding.
func readAdminReason(c *gin.Context) (string, error) {
	raw, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20))
	if err != nil {
		return "", apperr.New(apperr.KindInvalidArgument, "操作请求读取失败，内容不能超过 1 MB")
	}
	c.Request.Body = io.NopCloser(bytes.NewReader(raw))
	var input struct {
		Reason json.RawMessage `json:"reason"`
	}
	if len(raw) > 0 && (!bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) || !utf8.Valid(raw) || json.Unmarshal(raw, &input) != nil) {
		return "", apperr.New(apperr.KindInvalidArgument, "操作请求必须是有效的 JSON 对象")
	}
	var reason string
	if input.Reason != nil {
		if json.Unmarshal(input.Reason, &reason) != nil {
			return "", apperr.New(apperr.KindInvalidArgument, "操作原因必须是文字")
		}
	} else {
		// Old admin bundles sent a header, including for bodyless DELETE requests.
		reason = c.GetHeader("X-Admin-Reason")
	}
	reason = strings.TrimSpace(reason)
	if n := utf8.RuneCountInString(reason); n < 5 || n > 300 || strings.ContainsRune(reason, 0) {
		return "", apperr.New(apperr.KindInvalidArgument, "操作原因需填写 5 至 300 个字符")
	}
	return reason, nil
}

func parseUUIDParam(c *gin.Context, name string) (uuid.UUID, bool) {
	id, err := uuid.Parse(c.Param(name))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid "+name))
		return uuid.Nil, false
	}
	return id, true
}

func parsePositiveInt(value string, fallback int) int {
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < 1 {
		return fallback
	}
	return parsed
}

func (h *Handler) Create(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return
	}

	var req createWorkspaceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}

	result, err := h.service.CreateOrganization(c.Request.Context(), CreateOrganizationInput{
		Name:             req.Name,
		OrganizationType: req.OrganizationType,
		OwnerUserID:      actor.UserID,
	})
	if err != nil {
		if !h.record(c, audit.RecordInput{
			ActorType:    audit.ActorUser,
			ActorID:      audit.UserActorID(actor.UserID),
			Action:       "workspace.create",
			ResourceType: "workspace",
			Result:       audit.ResultFailure,
			Reason:       apperr.MessageOf(err),
		}) {
			return
		}
		httpx.WriteAppError(c, err)
		return
	}
	if !h.record(c, audit.RecordInput{
		WorkspaceID:  audit.WorkspaceID(result.Workspace.ID),
		ActorType:    audit.ActorUser,
		ActorID:      audit.UserActorID(actor.UserID),
		Action:       "workspace.create",
		ResourceType: "workspace",
		ResourceID:   audit.ResourceID(result.Workspace.ID),
		Result:       audit.ResultSuccess,
	}) {
		return
	}

	c.JSON(http.StatusCreated, result)
}

func (h *Handler) record(c *gin.Context, input audit.RecordInput) bool {
	if h.audit == nil {
		return true
	}
	if _, err := h.audit.Record(c.Request.Context(), audit.FromRequest(c, input)); err != nil {
		httpx.WriteAppError(c, err)
		return false
	}
	return true
}

func (h *Handler) AdminBoundDevices(c *gin.Context) {
	key, condition := "workspace_id", "a.workspace_id=$1"
	if c.Param("user_id") != "" {
		key, condition = "user_id", "a.assigned_by=$1 AND a.assigned_by_type='user'"
	}
	id, ok := parseUUIDParam(c, key)
	if !ok {
		return
	}
	page, size := normalizePage(parsePositiveInt(c.Query("page"), 1), 20)
	ctx := c.Request.Context()
	from := " FROM device_assignments a JOIN devices d ON d.id=a.device_id JOIN workspaces w ON w.id=a.workspace_id WHERE a.status='active' AND " + condition + " AND ($2='' OR strpos(lower(d.name),lower($2))>0 OR strpos(lower(d.asset_no),lower($2))>0)"
	search := strings.TrimSpace(c.Query("search"))
	var total int
	fail := func(err error) {
		httpx.WriteAppError(c, apperr.Wrap(apperr.KindInternal, "查询绑定设备失败", err))
	}
	if err := h.service.db.QueryRow(ctx, "SELECT count(*)"+from, id, search).Scan(&total); err != nil {
		fail(err)
		return
	}
	rows, err := h.service.db.Query(ctx, "SELECT d.id,d.name,coalesce(d.asset_no,''),w.id,w.name,a.assigned_at"+from+" ORDER BY a.assigned_at DESC,d.id LIMIT $3 OFFSET $4", id, search, size, (page-1)*size)
	if err != nil {
		fail(err)
		return
	}
	defer rows.Close()
	items := []gin.H{}
	for rows.Next() {
		var deviceID uuid.UUID
		var organizationID uuid.UUID
		var name, asset, workspace string
		var at time.Time
		if err := rows.Scan(&deviceID, &name, &asset, &organizationID, &workspace, &at); err != nil {
			fail(err)
			return
		}
		items = append(items, gin.H{"id": deviceID, "name": name, "asset_no": asset, "workspace": workspace, "workspace_id": organizationID, "assigned_at": at})
	}
	if err := rows.Err(); err != nil {
		fail(err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total})
}
