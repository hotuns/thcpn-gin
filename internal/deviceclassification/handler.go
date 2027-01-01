package deviceclassification

import (
	"encoding/json"
	"net/http"
	"strings"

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
	checker *permission.Checker
	audit   *audit.Service
}

type updateRequest struct {
	EcosystemID      *string  `json:"ecosystem_term_id"`
	ProductModelID   *string  `json:"product_model_id"`
	ProductTermID    *string  `json:"product_term_id"`
	AltitudeM        *float64 `json:"altitude_m"`
	OverriddenFields []string `json:"overridden_fields"`
	EcosystemSet     bool     `json:"-"`
	AltitudeSet      bool     `json:"-"`
	ProductModelSet  bool     `json:"-"`
	OverriddenSet    bool     `json:"-"`
}

func (r *updateRequest) UnmarshalJSON(data []byte) error {
	type alias updateRequest
	var decoded alias
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*r = updateRequest(decoded)
	_, r.EcosystemSet = raw["ecosystem_term_id"]
	_, r.AltitudeSet = raw["altitude_m"]
	_, r.ProductModelSet = raw["product_model_id"]
	_, r.OverriddenSet = raw["overridden_fields"]
	return nil
}

type termRequest struct {
	ID        string  `json:"id"`
	Kind      string  `json:"kind"`
	Code      string  `json:"code"`
	NameZH    string  `json:"name_zh"`
	NameEN    string  `json:"name_en"`
	ParentID  *string `json:"parent_id"`
	Status    string  `json:"status"`
	SortOrder int     `json:"sort_order"`
	Icon      *string `json:"icon"`
}

type productSeriesRequest struct {
	ID           string `json:"id"`
	Code         string `json:"code"`
	NameZH       string `json:"name_zh"`
	NameEN       string `json:"name_en"`
	BusinessType string `json:"business_type"`
	TargetKind   string `json:"target_kind"`
	Status       string `json:"status"`
	SortOrder    int    `json:"sort_order"`
}

type productModelRequest struct {
	OperationDefaults map[string]bool `json:"operation_defaults,omitempty"`
	ID                string          `json:"id"`
	SeriesID          string          `json:"series_id"`
	Code              string          `json:"code"`
	NameZH            string          `json:"name_zh"`
	NameEN            string          `json:"name_en"`
	SourceFamily      string          `json:"source_family"`
	Status            string          `json:"status"`
	SortOrder         int             `json:"sort_order"`
}

type bulkRequest struct {
	DeviceIDs  []string      `json:"device_ids"`
	Attributes updateRequest `json:"attributes"`
}

func NewHandler(service *Service, checker *permission.Checker, auditService *audit.Service) *Handler {
	return &Handler{service: service, checker: checker, audit: auditService}
}

func (h *Handler) Catalog(c *gin.Context) {
	items, err := h.service.Catalog(c.Request.Context(), false)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (h *Handler) AdminCatalog(c *gin.Context) {
	items, err := h.service.Catalog(c.Request.Context(), true)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (h *Handler) ProductCatalog(c *gin.Context) {
	catalog, err := h.service.ProductCatalog(c.Request.Context(), false)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, catalog)
}

func (h *Handler) AdminProductCatalog(c *gin.Context) {
	catalog, err := h.service.ProductCatalog(c.Request.Context(), true)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, catalog)
}

func (h *Handler) AdminUpsertProductSeries(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	var req productSeriesRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	item := ProductSeries{
		Code:         req.Code,
		NameZH:       req.NameZH,
		NameEN:       req.NameEN,
		BusinessType: req.BusinessType,
		TargetKind:   req.TargetKind,
		Status:       req.Status,
		SortOrder:    req.SortOrder,
	}
	if strings.TrimSpace(req.ID) != "" {
		id, err := uuid.Parse(strings.TrimSpace(req.ID))
		if err != nil || id == uuid.Nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid product series id"))
			return
		}
		item.ID = id
	}
	result, err := h.service.UpsertProductSeries(c.Request.Context(), item)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.recordResource(c, audit.ActorSystemAdmin, actor.UserID, result.ID, "product_series", "product_series.upsert", audit.ResultSuccess, result.Code)
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminDeleteProductSeries(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	id, err := uuid.Parse(c.Param("series_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid product series id"))
		return
	}
	if err := h.service.DeleteProductSeries(c.Request.Context(), id); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.recordResource(c, audit.ActorSystemAdmin, actor.UserID, id, "product_series", "product_series.delete", audit.ResultSuccess, "")
	c.Status(http.StatusNoContent)
}

func (h *Handler) AdminUpsertProductModel(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	var req productModelRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	seriesID, err := uuid.Parse(strings.TrimSpace(req.SeriesID))
	if err != nil || seriesID == uuid.Nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid series_id"))
		return
	}
	item := ProductModel{
		OperationDefaults: req.OperationDefaults,
		SeriesID:          seriesID,
		Code:              req.Code,
		NameZH:            req.NameZH,
		NameEN:            req.NameEN,
		SourceFamily:      req.SourceFamily,
		Status:            req.Status,
		SortOrder:         req.SortOrder,
	}
	if strings.TrimSpace(req.ID) != "" {
		id, err := uuid.Parse(strings.TrimSpace(req.ID))
		if err != nil || id == uuid.Nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid product model id"))
			return
		}
		item.ID = id
	}
	result, err := h.service.UpsertProductModel(c.Request.Context(), item)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.recordResource(c, audit.ActorSystemAdmin, actor.UserID, result.ID, "product_model", "product_model.upsert", audit.ResultSuccess, result.Code)
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminDeleteProductModel(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	id, err := uuid.Parse(c.Param("model_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid product model id"))
		return
	}
	if err := h.service.DeleteProductModel(c.Request.Context(), id); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.recordResource(c, audit.ActorSystemAdmin, actor.UserID, id, "product_model", "product_model.delete", audit.ResultSuccess, "")
	c.Status(http.StatusNoContent)
}

func (h *Handler) Get(c *gin.Context) {
	id, _, ok := h.authorize(c, "device.view")
	if !ok {
		return
	}
	result, err := h.service.Get(c.Request.Context(), id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) Update(c *gin.Context) {
	id, actor, ok := h.authorize(c, "device.configure")
	if !ok {
		return
	}
	var req updateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	input, err := parseUpdate(id, actor.UserID, "user", req)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	result, err := h.service.Update(c.Request.Context(), input)
	if err != nil {
		h.record(c, audit.ActorUser, actor.UserID, id, "device.environment.update", audit.ResultFailure, apperr.MessageOf(err))
		httpx.WriteAppError(c, err)
		return
	}
	if !h.record(c, audit.ActorUser, actor.UserID, id, "device.environment.update", audit.ResultSuccess, strings.Join(req.OverriddenFields, ",")) {
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) Map(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return
	}
	workspaceID, err := uuid.Parse(c.Query("workspace_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid workspace_id"))
		return
	}
	var result MapResult
	if actor.IsDemo {
		result, err = h.service.MapDemo(c.Request.Context(), actor.UserID, workspaceID, c.Query("include_children") == "true")
	} else {
		result, err = h.service.Map(c.Request.Context(), &workspaceID, c.Query("include_children") == "true")
	}
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	filtered := make([]MapItem, 0, len(result.Items))
	for _, item := range result.Items {
		targetID := item.DeviceID
		// Indexed LoRa nodes have a synthetic map ID. Authorize their gateway.
		if item.GatewayDeviceID != nil {
			targetID = *item.GatewayDeviceID
		}
		decision, checkErr := h.checker.Can(c.Request.Context(), permission.Actor{UserID: actor.UserID}, "device.view", permission.ResourceRef{Type: "device", ID: targetID})
		if checkErr != nil {
			httpx.WriteAppError(c, checkErr)
			return
		}
		if decision.Allowed {
			filtered = append(filtered, item)
		}
	}
	result.Items = filtered
	recount(&result)
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminMap(c *gin.Context) {
	result, err := h.service.Map(c.Request.Context(), nil, c.Query("include_children") == "true")
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminGet(c *gin.Context) {
	id, err := uuid.Parse(c.Param("device_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid device_id"))
		return
	}
	result, err := h.service.Get(c.Request.Context(), id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminUpdate(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	id, err := uuid.Parse(c.Param("device_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid device_id"))
		return
	}
	var req updateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	input, err := parseUpdate(id, actor.UserID, "system_admin", req)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	result, err := h.service.Update(c.Request.Context(), input)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.record(c, audit.ActorSystemAdmin, actor.UserID, id, "device.environment.update", audit.ResultSuccess, strings.Join(req.OverriddenFields, ","))
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminUpsertTerm(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	var req termRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	item := Term{Kind: req.Kind, Code: req.Code, NameZH: req.NameZH, NameEN: req.NameEN, Status: req.Status, SortOrder: req.SortOrder, Icon: req.Icon}
	if req.ID != "" {
		id, err := uuid.Parse(req.ID)
		if err != nil || id == uuid.Nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid taxonomy id"))
			return
		}
		item.ID = id
	}
	if req.ParentID != nil && *req.ParentID != "" {
		id, err := uuid.Parse(*req.ParentID)
		if err != nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid parent_id"))
			return
		}
		item.ParentID = &id
	}
	result, err := h.service.UpsertTerm(c.Request.Context(), item)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.record(c, audit.ActorSystemAdmin, actor.UserID, result.ID, "device.taxonomy.update", audit.ResultSuccess, result.Kind+":"+result.Code)
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminDeleteTerm(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	id, err := uuid.Parse(c.Param("term_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid taxonomy id"))
		return
	}
	if err := h.service.DeleteTerm(c.Request.Context(), id); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	h.record(c, audit.ActorSystemAdmin, actor.UserID, id, "device.taxonomy.delete", audit.ResultSuccess, "")
	c.Status(http.StatusNoContent)
}

func (h *Handler) AdminBulkUpdate(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	var req bulkRequest
	if err := c.ShouldBindJSON(&req); err != nil || len(req.DeviceIDs) == 0 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "device_ids are required"))
		return
	}
	updated := 0
	failures := []gin.H{}
	for _, raw := range req.DeviceIDs {
		id, err := uuid.Parse(raw)
		if err != nil {
			failures = append(failures, gin.H{"device_id": raw, "error": "invalid device id"})
			continue
		}
		input, parseErr := parseUpdate(id, actor.UserID, "system_admin", req.Attributes)
		if parseErr != nil {
			failures = append(failures, gin.H{"device_id": raw, "error": parseErr.Error()})
			continue
		}
		if _, err = h.service.Update(c.Request.Context(), input); err != nil {
			failures = append(failures, gin.H{"device_id": raw, "error": apperr.MessageOf(err)})
			continue
		}
		updated++
	}
	h.record(c, audit.ActorSystemAdmin, actor.UserID, uuid.Nil, "device.environment.bulk_update", audit.ResultSuccess, "updated devices")
	c.JSON(http.StatusOK, gin.H{"updated": updated, "failed": len(failures), "failures": failures})
}

func (h *Handler) GetSite(c *gin.Context) {
	id, _, ok := h.authorizeSite(c, "site.view")
	if !ok {
		return
	}
	result, err := h.service.GetSite(c.Request.Context(), id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) UpdateSite(c *gin.Context) {
	id, actor, ok := h.authorizeSite(c, "site.manage")
	if !ok {
		return
	}
	h.updateSite(c, id, actor.UserID, audit.ActorUser)
}

func (h *Handler) AdminGetSite(c *gin.Context) {
	id, err := uuid.Parse(c.Param("site_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid site_id"))
		return
	}
	result, err := h.service.GetSite(c.Request.Context(), id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) AdminUpdateSite(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		return
	}
	id, err := uuid.Parse(c.Param("site_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid site_id"))
		return
	}
	h.updateSite(c, id, actor.UserID, audit.ActorSystemAdmin)
}

func (h *Handler) updateSite(c *gin.Context, siteID, actorID uuid.UUID, actorType string) {
	var req updateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid request body"))
		return
	}
	parsed, err := parseUpdate(uuid.Nil, actorID, actorType, req)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	result, err := h.service.UpdateSite(c.Request.Context(), UpdateSiteInput{
		SiteID:       siteID,
		EcosystemID:  parsed.EcosystemID,
		AltitudeM:    parsed.AltitudeM,
		AltitudeSet:  req.AltitudeSet,
		EcosystemSet: req.EcosystemSet,
		ActorID:      actorID,
		ActorType:    actorType,
	})
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if !h.recordResource(c, actorType, actorID, siteID, "site", "site.environment.update", audit.ResultSuccess, "updated site defaults") {
		return
	}
	c.JSON(http.StatusOK, result)
}

func (h *Handler) authorize(c *gin.Context, action string) (uuid.UUID, auth.Actor, bool) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return uuid.Nil, auth.Actor{}, false
	}
	id, err := uuid.Parse(c.Param("device_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid device_id"))
		return uuid.Nil, auth.Actor{}, false
	}
	decision, err := h.checker.Can(c.Request.Context(), permission.Actor{UserID: actor.UserID}, action, permission.ResourceRef{Type: "device", ID: id})
	if err != nil {
		httpx.WriteAppError(c, err)
		return uuid.Nil, auth.Actor{}, false
	}
	if !decision.Allowed {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "permission denied"))
		return uuid.Nil, auth.Actor{}, false
	}
	return id, actor, true
}

func (h *Handler) authorizeSite(c *gin.Context, action string) (uuid.UUID, auth.Actor, bool) {
	actor, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "missing authenticated user"))
		return uuid.Nil, auth.Actor{}, false
	}
	id, err := uuid.Parse(c.Param("site_id"))
	if err != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "invalid site_id"))
		return uuid.Nil, auth.Actor{}, false
	}
	decision, err := h.checker.Can(c.Request.Context(), permission.Actor{UserID: actor.UserID}, action, permission.ResourceRef{Type: "site", ID: id})
	if err != nil {
		httpx.WriteAppError(c, err)
		return uuid.Nil, auth.Actor{}, false
	}
	if !decision.Allowed {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "permission denied"))
		return uuid.Nil, auth.Actor{}, false
	}
	return id, actor, true
}

func parseUpdate(deviceID, actorID uuid.UUID, actorType string, req updateRequest) (UpdateInput, error) {
	if !req.ProductModelSet && req.ProductTermID != nil {
		return UpdateInput{}, apperr.New(apperr.KindInvalidArgument, "产品型号目录已更新，请刷新页面并重新选择型号")
	}
	if deviceID != uuid.Nil {
		if req.AltitudeM != nil {
			return UpdateInput{}, apperr.New(apperr.KindInvalidArgument, "device altitude is managed by its source")
		}
		for _, field := range req.OverriddenFields {
			if field == "altitude_m" {
				return UpdateInput{}, apperr.New(apperr.KindInvalidArgument, "device altitude cannot be overridden")
			}
		}
	}
	ecosystem, err := parseOptional(req.EcosystemID)
	if err != nil {
		return UpdateInput{}, err
	}
	productModel, err := parseOptional(req.ProductModelID)
	if err != nil {
		return UpdateInput{}, err
	}
	return UpdateInput{
		DeviceID:         deviceID,
		EcosystemID:      ecosystem,
		EcosystemSet:     req.EcosystemSet,
		ProductModelID:   productModel,
		ProductModelSet:  req.ProductModelSet,
		AltitudeM:        req.AltitudeM,
		OverriddenFields: req.OverriddenFields,
		OverriddenSet:    req.OverriddenSet,
		ActorID:          actorID,
		ActorType:        actorType,
	}, nil
}

func parseOptional(raw *string) (*uuid.UUID, error) {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil, nil
	}
	id, err := uuid.Parse(*raw)
	if err != nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "invalid id")
	}
	return &id, nil
}

func recount(result *MapResult) {
	result.Total = len(result.Items)
	result.Located = 0
	result.Unlocated = 0
	result.Unclassified = 0
	for _, item := range result.Items {
		if item.Latitude != nil && item.Longitude != nil {
			result.Located++
		} else {
			result.Unlocated++
		}
		if item.Environment.Ecosystem == nil {
			result.Unclassified++
		}
	}
}

func (h *Handler) record(c *gin.Context, actorType string, actorID, resourceID uuid.UUID, action, result, reason string) bool {
	return h.recordResource(c, actorType, actorID, resourceID, "device", action, result, reason)
}

func (h *Handler) recordResource(c *gin.Context, actorType string, actorID, resourceID uuid.UUID, resourceType, action, result, reason string) bool {
	if h.audit == nil {
		return true
	}
	input := audit.RecordInput{ActorType: actorType, Action: action, ResourceType: resourceType, Result: result, Reason: reason}
	if actorType == audit.ActorSystemAdmin {
		input.ActorAdminID = &actorID
	} else {
		input.ActorID = &actorID
	}
	if resourceID != uuid.Nil {
		input.ResourceID = &resourceID
	}
	_, err := h.audit.Record(c.Request.Context(), audit.FromRequest(c, input))
	if err != nil {
		httpx.WriteAppError(c, err)
		return false
	}
	return true
}
