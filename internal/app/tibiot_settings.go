package app

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"thcpn-gin/internal/adminauth"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/systemsettings"
)

func registerSIMSettings(admin *gin.RouterGroup, svc *systemsettings.Service) {
	const path = "/settings/tibiot"
	admin.GET(path, func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		info, err := svc.SIMSettings(c.Request.Context())
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		c.JSON(http.StatusOK, info)
	})
	save := func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		actor, ok := adminauth.ActorFromContext(c)
		if !ok {
			httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "administrator required"))
			return
		}
		var req struct {
			Username string `json:"username"`
			Password string `json:"password"`
		}
		clear := c.Request.Method == http.MethodDelete
		if !clear && c.ShouldBindJSON(&req) != nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "请填写物联卡接口账号和密码"))
			return
		}
		info, err := svc.SaveSIM(c.Request.Context(), req.Username, req.Password, clear, systemsettings.Actor{ID: actor.UserID, IP: c.ClientIP(), UserAgent: c.Request.UserAgent(), RequestID: httpx.RequestIDFromContext(c)})
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		c.JSON(http.StatusOK, info)
	}
	admin.PUT(path, save)
	admin.DELETE(path, save)
}
