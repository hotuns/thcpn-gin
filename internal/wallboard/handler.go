package wallboard

import (
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/permission"
)

type Handler struct {
	admin   bool
	service *Service
	checker *permission.Checker
}

func NewHandler(service *Service, checker *permission.Checker) *Handler {
	return &Handler{service: service, checker: checker}
}

func NewAdminHandler(service *Service) *Handler { return &Handler{service: service, admin: true} }

func (h *Handler) ScopeOptions(c *gin.Context) {
	rows, err := h.service.db.Query(c.Request.Context(), `SELECT s.id,s.name,p.id,p.name FROM sites s JOIN projects p ON p.id=s.project_id WHERE s.status='active' ORDER BY p.name,s.name,s.id`)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	defer rows.Close()
	sites := []gin.H{}
	projects := []gin.H{}
	seen := map[string]bool{}
	for rows.Next() {
		var id, name, project, projectName string
		if err := rows.Scan(&id, &name, &project, &projectName); err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		sites = append(sites, gin.H{"id": id, "name": name, "project_id": project})
		if !seen[project] {
			projects = append(projects, gin.H{"id": project, "name": projectName})
			seen[project] = true
		}
	}
	if err := rows.Err(); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"sites": sites, "projects": projects})
}

func (h *Handler) Templates(c *gin.Context) {
	items, err := h.service.Templates(c.Request.Context(), false)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}
func (h *Handler) Preview(c *gin.Context) {
	item, err := h.service.Template(c.Request.Context(), c.Param("code"), true)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	sample, err := PreviewSnapshot(item)
	if err != nil {
		httpx.WriteAppError(c, apperr.Wrap(apperr.KindInternal, "read template preview", err))
		return
	}
	c.JSON(http.StatusOK, gin.H{"template": item, "snapshot": sample})
}
func (h *Handler) List(c *gin.Context) {
	workspaceID, actor, ok := h.authorize(c, "wallboard.view")
	if !ok {
		return
	}
	items, err := h.service.List(c.Request.Context(), workspaceID)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if h.admin {
		c.JSON(http.StatusOK, gin.H{"items": items, "can_manage": true})
		return
	}
	manage, err := h.checker.Can(c.Request.Context(), permission.Actor{UserID: actor.UserID}, "wallboard.manage", permission.ResourceRef{Type: "workspace", ID: workspaceID})
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "can_manage": manage.Allowed})
}
func (h *Handler) Get(c *gin.Context) {
	workspaceID, _, id, ok := h.authorizeItem(c, "wallboard.view")
	if !ok {
		return
	}
	item, err := h.service.Get(c.Request.Context(), workspaceID, id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, item)
}

type saveRequest struct {
	Name         string          `json:"name"`
	TemplateCode string          `json:"template_code"`
	Config       json.RawMessage `json:"config"`
}

func (h *Handler) Create(c *gin.Context) {
	workspaceID, actor, ok := h.authorize(c, "wallboard.manage")
	if !ok {
		return
	}
	var req saveRequest
	if c.ShouldBindJSON(&req) != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	item, err := h.service.Save(c.Request.Context(), workspaceID, actor.UserID, uuid.Nil, req.Name, req.TemplateCode, req.Config)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusCreated, item)
}
func (h *Handler) Update(c *gin.Context) {
	workspaceID, actor, id, ok := h.authorizeItem(c, "wallboard.manage")
	if !ok {
		return
	}
	current, err := h.service.Get(c.Request.Context(), workspaceID, id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	var req saveRequest
	if c.ShouldBindJSON(&req) != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	item, err := h.service.Save(c.Request.Context(), workspaceID, actor.UserID, id, req.Name, current.TemplateCode, req.Config)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, item)
}
func (h *Handler) Delete(c *gin.Context) {
	workspaceID, _, id, ok := h.authorizeItem(c, "wallboard.manage")
	if !ok {
		return
	}
	if err := h.service.Archive(c.Request.Context(), workspaceID, id); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
func (h *Handler) Snapshot(c *gin.Context) {
	workspaceID, _, id, ok := h.authorizeItem(c, "wallboard.view")
	if !ok {
		return
	}
	item, err := h.service.Snapshot(c.Request.Context(), workspaceID, id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, item)
}

func (h *Handler) authorize(c *gin.Context, action string) (uuid.UUID, auth.Actor, bool) {
	if h.admin {
		actor, ok := auth.ActorFromContext(c)
		if !ok || !actor.IsSystemAdmin {
			httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "administrator required"))
			return uuid.Nil, auth.Actor{}, false
		}
		return uuid.Nil, actor, true
	}
	workspaceID, err := uuid.Parse(c.Param("workspace_id"))
	if err != nil || workspaceID == uuid.Nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid workspace_id"))
		return uuid.Nil, auth.Actor{}, false
	}
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return uuid.Nil, auth.Actor{}, false
	}
	decision, err := h.checker.Can(c.Request.Context(), permission.Actor{UserID: actor.UserID}, action, permission.ResourceRef{Type: "workspace", ID: workspaceID})
	if err != nil {
		httpx.WriteAppError(c, err)
		return uuid.Nil, auth.Actor{}, false
	}
	if !decision.Allowed {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "permission denied"))
		return uuid.Nil, auth.Actor{}, false
	}
	return workspaceID, actor, true
}
func (h *Handler) authorizeItem(c *gin.Context, action string) (uuid.UUID, auth.Actor, uuid.UUID, bool) {
	workspaceID, actor, ok := h.authorize(c, action)
	if !ok {
		return uuid.Nil, auth.Actor{}, uuid.Nil, false
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil || id == uuid.Nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid wallboard id"))
		return uuid.Nil, auth.Actor{}, uuid.Nil, false
	}
	return workspaceID, actor, id, true
}
