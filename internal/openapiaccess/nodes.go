package openapiaccess

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"net/http"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/httpx"
)

type openNode struct {
	DeviceID uuid.UUID   `json:"device_id"`
	Name     string      `json:"name"`
	AssetNo  string      `json:"asset_no,omitempty"`
	SN       string      `json:"node_sn,omitempty"`
	Index    *int        `json:"node_index,omitempty"`
	Streams  []uuid.UUID `json:"data_stream_ids"`
}

func (h *Handler) Nodes(c *gin.Context) {
	_, id, ok := h.openDevice(c)
	if !ok {
		return
	}
	nodes, err := device.NewService(h.service.db).ListGatewayNodesInScope(c.Request.Context(), id, "bound")
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	items := make([]openNode, 0, len(nodes))
	for _, n := range nodes {
		item := openNode{DeviceID: id, Name: n.Name, AssetNo: n.AssetNo, SN: n.NodeSN, Index: n.Target.NodeIndex, Streams: []uuid.UUID{}}
		if n.Target.DeviceID != nil {
			item.DeviceID = *n.Target.DeviceID
			if n.HardwareSN != nil {
				item.SN = *n.HardwareSN
			}
		}
		for _, s := range n.Streams {
			item.Streams = append(item.Streams, s.ID)
		}
		items = append(items, item)
	}
	c.JSON(http.StatusOK, gin.H{"gateway_device_id": id, "items": items, "total": len(items)})
}

func (h *Handler) Runtime(c *gin.Context) {
	_, id, ok := h.openDevice(c)
	if !ok {
		return
	}
	index, err := intParam(c, "node_index", 0, 1, 254)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	status, err := h.dataSources.OperationalStatus(c.Request.Context(), id, index)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, status)
}
