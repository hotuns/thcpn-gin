package telemetry

import (
	"github.com/gin-gonic/gin"
	"net/http"
	"net/http/httptest"
	"testing"
	"thcpn-gin/internal/config"
)

func TestStatusHistoryAccessAndRange(t *testing.T) {
	r := gin.New()
	h := NewHandler(NewService(nil, nil, nil, config.QueryLimitsConfig{MaxHistoryDays: 7}), nil)
	r.GET("/devices/:device_id/runtime/history", h.StatusHistory)
	r.GET("/admin/devices/:device_id/runtime/history", h.AdminStatusHistory)
	path := "/devices/00000000-0000-0000-0000-000000000001/runtime/history?start_time=2026-01-01T00:00:00Z&"
	for _, tc := range []struct {
		url  string
		want int
	}{
		{path + "end_time=2026-01-02T00:00:00Z&metric=battery", 401},
		{"/admin" + path + "end_time=2026-01-02T00:00:00Z&metric=iccid", 400},
		{"/admin" + path + "end_time=2026-02-02T00:00:00Z&metric=signal", 400},
		{"/admin" + path + "end_time=2025-12-02T00:00:00Z&metric=signal", 400},
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, tc.url, nil))
		if w.Code != tc.want {
			t.Errorf("%s: got %d: %s", tc.url, w.Code, w.Body.String())
		}
	}
}
