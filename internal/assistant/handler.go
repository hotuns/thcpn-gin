package assistant

import (
	"errors"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"net/http"
	"strconv"
	"strings"
	"thcpn-gin/internal/adminauth"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/systemsettings"
	"time"
)

func (s *Service) Register(admin, users *gin.RouterGroup) {
	s.client = modelClient()
	admin.GET("/settings/assistant", s.settings)
	admin.PUT("/settings/assistant", s.settings)
	admin.DELETE("/settings/assistant", s.settings)
	admin.GET("/settings/assistant/usage", s.usage)
	users.GET("/assistant/status", s.status)
	users.POST("/workspaces/:workspace_id/assistant", s.ask)
	history := users.Group("/workspaces/:workspace_id/assistant/conversations")
	history.GET("", s.conversations)
	history.GET("/:conversation_id", s.conversations)
	history.PATCH("/:conversation_id", s.conversations)
	history.DELETE("/:conversation_id", s.conversations)
}
func (s *Service) settings(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	a, ok := adminauth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "administrator required"))
		return
	}
	var v systemsettings.AssistantSettings
	var err error
	if c.Request.Method == http.MethodGet {
		v, err = s.Settings.AssistantSettings(c.Request.Context())
	} else {
		var in systemsettings.AssistantInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 10000)
		if c.Request.Method == http.MethodPut && c.ShouldBindJSON(&in) != nil {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "模型配置格式无效"))
			return
		}
		v, err = s.Settings.SaveAssistant(c.Request.Context(), in, c.Request.Method == http.MethodDelete, systemsettings.Actor{ID: a.UserID, IP: c.ClientIP(), UserAgent: c.Request.UserAgent(), RequestID: httpx.RequestIDFromContext(c)})
	}
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(200, v)
}
func (s *Service) usage(c *gin.Context) {
	month, err := time.ParseInLocation("2006-01", c.DefaultQuery("month", time.Now().In(beijing).Format("2006-01")), beijing)
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	search := strings.TrimSpace(c.Query("search"))
	if err != nil || page < 1 || page > 100000 || len(search) > 300 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "请检查统计月份、组织名称和页码"))
		return
	}
	items, total, err := report(c.Request.Context(), s.DB, month, search, page)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(200, gin.H{"items": items, "total": total})
}
func (s *Service) status(c *gin.Context) {
	v, err := s.Settings.AssistantSettings(c.Request.Context())
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(200, gin.H{"enabled": v.Enabled})
}
func (s *Service) ask(c *gin.Context) {
	a, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "请登录"))
		return
	}
	w, e := uuid.Parse(c.Param("workspace_id"))
	var q Question
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64000)
	if e != nil || c.ShouldBindJSON(&q) != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "请检查提问内容和组织"))
		return
	}
	ans, e := s.Ask(c.Request.Context(), a, w, q)
	if e != nil {
		var upstream providerError
		if errors.As(e, &upstream) {
			httpx.WriteError(c, 502, "ASSISTANT_PROVIDER_ERROR", upstream.Error())
		} else {
			httpx.WriteAppError(c, e)
		}
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(200, ans)
}
