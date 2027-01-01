package app

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
)

// Demo accounts own the presentation, never the referenced hardware. Match
// registered routes so aliases, encodings and future device writes cannot
// circumvent the guard. Device PATCH and unbind have demo-only handlers.
func demoDeviceAccess(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok || !actor.IsDemo {
		c.Next()
		return
	}
	path := strings.TrimPrefix(c.FullPath(), "/api/v1")
	method := c.Request.Method
	blocked := path == "/devices/:device_id/public-access"
	if method != http.MethodGet && method != http.MethodHead {
		switch {
		case method == http.MethodPatch && path == "/devices/:device_id":
		case method == http.MethodPost && (path == "/devices/:device_id/unbind" || path == "/devices/:device_id/camera/live-session" || path == "/devices/:device_id/computed-streams/preview"):
		case strings.HasPrefix(path, "/devices"), strings.HasPrefix(path, "/device-claims/"), strings.HasPrefix(path, "/data-streams"), strings.HasPrefix(path, "/media"),
			strings.HasPrefix(path, "/access-grants"), strings.HasPrefix(path, "/invitations"),
			strings.HasPrefix(path, "/workspaces/:workspace_id/members"), strings.HasPrefix(path, "/workspaces/:workspace_id/api-keys"):
			blocked = true
		}
	}
	if blocked {
		c.Abort()
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "演示账号仅可查看真实设备，请在演示设备中管理选择和名称"))
		return
	}
	c.Next()
}
