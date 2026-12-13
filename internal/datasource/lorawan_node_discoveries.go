package datasource

import (
	"fmt"
	"net/http"
	"strconv"
	"thcpn-gin/internal/audit"

	"github.com/gin-gonic/gin"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
)

// Discovery is a device-side fact. The platform scopes it to this gateway;
// confirmation uses the existing audited physical-node operations.
func (h *Handler) AdminLoRaWANNodeDiscoveries(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok || !actor.IsSystemAdmin {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "administrator session required"))
		return
	}
	id, ok := parseUUIDParam(c, "device_id")
	if !ok {
		return
	}
	page, err := strconv.Atoi(c.DefaultQuery("page", "1"))
	if err != nil || page < 1 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "页码必须为大于 0 的整数"))
		return
	}
	pageSize, err := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if err != nil || pageSize < 1 || pageSize > 50 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "每页数量必须为 1～50 的整数"))
		return
	}
	payload, err := h.service.LoRaWAN.ListPendingNodeDiscoveries(c.Request.Context(), id, page, pageSize)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	writeLoRaWANV2Payload(c, http.StatusOK, payload)
}

func (h *Handler) AdminIgnoreLoRaWANNodeDiscovery(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok || !actor.IsSystemAdmin {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "administrator session required"))
		return
	}
	id, ok := parseUUIDParam(c, "device_id")
	if !ok {
		return
	}
	discoveryID, err := strconv.ParseInt(c.Param("discovery_id"), 10, 64)
	if err != nil || discoveryID < 1 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "无效的节点发现记录编号"))
		return
	}
	payload, err := h.service.LoRaWAN.IgnoreNodeDiscovery(c.Request.Context(), id, discoveryID)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	writeLoRaWANV2Payload(c, http.StatusOK, payload)
}

func (h *Handler) AdminAutoBindRecoveries(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok || !actor.IsSystemAdmin {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "administrator session required"))
		return
	}
	id, ok := parseUUIDParam(c, "device_id")
	if !ok {
		return
	}
	var input any
	var item struct {
		ID      uint64 `json:"id" binding:"required"`
		Index   uint8  `json:"node_index" binding:"required,max=254"`
		SN      string `json:"node_sn" binding:"required,len=12,hexadecimal"`
		Version string `json:"version" binding:"required,max=200"`
	}
	if c.Request.Method == http.MethodPost {
		if c.ShouldBindJSON(&item) != nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "节点信息无效，请刷新"))
			return
		}
		input = item
	}
	payload, err := h.service.LoRaWAN.AutoBindRecoveries(c.Request.Context(), id, c.Request.Method, input)
	if input != nil {
		result := audit.ResultSuccess
		if err != nil {
			result = audit.ResultFailure
		}
		if !h.record(c, audit.RecordInput{Action: "device.lorawan.restore_auto_bind", ResourceType: "device", ResourceID: audit.ResourceID(id), Result: result, Reason: fmt.Sprintf("恢复自动绑定 序号 %d SN %s 发现记录 %d", item.Index, item.SN, item.ID)}) {
			return
		}
	}
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	writeLoRaWANV2Payload(c, http.StatusOK, payload)
}
