package datastream

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"strconv"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/httpx"
)

func (h *Handler) AdminStandards(c *gin.Context) {
	items, err := h.service.Standards(c.Request.Context())
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(200, gin.H{"items": items})
}
func (h *Handler) AdminFields(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	var device *uuid.UUID
	if id := c.Query("device_id"); id != "" {
		d, ok := parseUUIDValue(id, "device_id", c)
		if !ok {
			return
		}
		device = &d
	}
	items, total, err := h.service.StreamFields(c.Request.Context(), c.Query("q"), c.Query("standard_code"), device, page, size)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(200, gin.H{"items": items, "total": total})
}
func (h *Handler) AdminSaveStandard(c *gin.Context) {
	var m Standard
	if c.ShouldBindJSON(&m) != nil || m.Code != c.Param("code") {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "标准指标参数不正确"))
		return
	}
	entry := audit.FromRequest(c, audit.RecordInput{Action: "standard_metric.save", ResourceType: "standard_metric", Result: audit.ResultSuccess})
	item, err := h.service.SaveStandard(c.Request.Context(), m, entry)
	if err != nil {
		entry.Result = audit.ResultFailure
		entry.Reason = apperr.MessageOf(err)
		if h.record(c, entry) {
			httpx.WriteAppError(c, err)
		}
		return
	}
	c.JSON(200, item)
}
func (h *Handler) AdminSaveFields(c *gin.Context) {
	var req struct {
		Items []FieldChange `json:"items"`
	}
	if c.ShouldBindJSON(&req) != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "数据流关联参数不正确"))
		return
	}
	entry := audit.FromRequest(c, audit.RecordInput{Action: "data_stream.observation", ResourceType: "data_stream", Result: audit.ResultSuccess})
	if err := h.service.SaveFields(c.Request.Context(), req.Items, entry); err != nil {
		entry.Result = audit.ResultFailure
		entry.Reason = apperr.MessageOf(err)
		if h.record(c, entry) {
			httpx.WriteAppError(c, err)
		}
		return
	}
	c.Status(204)
}
