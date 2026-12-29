package telemetry

import (
	"github.com/gin-gonic/gin"
	"net/http"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/observation"
	"thcpn-gin/internal/systemsettings"
)

func (h *Handler) StatusHistory(c *gin.Context)      { h.statusHistory(c, false) }
func (h *Handler) AdminStatusHistory(c *gin.Context) { h.statusHistory(c, true) }

func (h *Handler) statusHistory(c *gin.Context, admin bool) {
	id, ok := parseUUIDParam(c, "device_id")
	if !ok || (!admin && !h.authorize(c, "device", id, telemetryHistoryAction)) {
		return
	}
	start, ok := parseTimeQuery(c, "start_time")
	if !ok {
		return
	}
	end, ok := parseTimeQuery(c, "end_time")
	if !ok {
		return
	}
	ctx := c.Request.Context()
	if admin {
		ctx = observation.AdminContext(ctx)
	}
	s := h.service
	if err := validateTimeRange(start, end, systemsettings.Query(ctx, s.limits, "query_days")); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if err := s.validateHistoryWindowForQuery(ctx, QueryInput{DeviceID: &id, StartTime: start, EndTime: end}, admin); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	points, err := s.dataSources.StatusHistory(ctx, id, c.Query("metric"), start, end)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if points == nil {
		points = []Point{}
	}
	c.JSON(http.StatusOK, gin.H{"points": points})
}
