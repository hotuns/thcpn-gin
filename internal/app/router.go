package app

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"thcpn-gin/internal/systemsettings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/redis/go-redis/v9"

	"thcpn-gin/internal/accessgrant"
	"thcpn-gin/internal/adminauth"
	"thcpn-gin/internal/adminuser"
	"thcpn-gin/internal/alerting"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/assistant"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/billing"
	"thcpn-gin/internal/camera"
	"thcpn-gin/internal/computedstream"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/dashboard"
	"thcpn-gin/internal/dataset"
	"thcpn-gin/internal/datasource"
	"thcpn-gin/internal/datastream"
	"thcpn-gin/internal/db"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/demoshowcase"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/deviceclaim"
	"thcpn-gin/internal/deviceclassification"
	"thcpn-gin/internal/deviceprofile"
	emailx "thcpn-gin/internal/email"
	"thcpn-gin/internal/export"
	"thcpn-gin/internal/firmware"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/inspection"
	"thcpn-gin/internal/loginvisual"
	"thcpn-gin/internal/media"
	"thcpn-gin/internal/member"
	"thcpn-gin/internal/notification"
	"thcpn-gin/internal/objectstore"
	"thcpn-gin/internal/observation"
	"thcpn-gin/internal/openapiaccess"
	"thcpn-gin/internal/permission"
	"thcpn-gin/internal/platformlog"
	"thcpn-gin/internal/processing"
	"thcpn-gin/internal/project"
	"thcpn-gin/internal/publicdevice"
	"thcpn-gin/internal/site"
	smsx "thcpn-gin/internal/sms"
	"thcpn-gin/internal/systemadmin"
	"thcpn-gin/internal/task"
	"thcpn-gin/internal/telemetry"
	"thcpn-gin/internal/user"
	"thcpn-gin/internal/wallboard"
	"thcpn-gin/internal/workspace"
)

type Dependencies struct {
	Logger       *slog.Logger
	Postgres     *pgxpool.Pool
	Redis        *redis.Client
	Config       config.Config
	PlatformLogs *platformlog.Store
}

type statusResponse struct {
	Status string `json:"status"`
}

func NewRouter(deps Dependencies) (*gin.Engine, error) {
	gin.SetMode(gin.ReleaseMode)

	cfg := deps.Config
	if cfg.Auth.JWTSecret == "" {
		cfg = config.Default()
	}

	router := gin.New()
	router.Use(gin.Recovery())
	router.Use(httpx.RequestID())
	if cfg.Tracing.Enabled {
		router.Use(httpx.Trace(cfg.Tracing.ServiceName, "/metrics"))
	}
	router.Use(httpx.Metrics())
	router.Use(httpx.AccessLog(deps.Logger))

	router.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, statusResponse{Status: "ok"})
	})
	router.GET("/readyz", readyHandler(deps))
	router.GET("/metrics", gin.WrapH(promhttp.Handler()))

	if deps.Postgres != nil {
		if err := registerAPIV1(router, deps, cfg); err != nil {
			return nil, err
		}
	}

	return router, nil
}

func registerAPIV1(router *gin.Engine, deps Dependencies, cfg config.Config) error {
	settingsService := systemsettings.New(deps.Postgres, cfg)
	userService := user.NewService(deps.Postgres)
	workspaceService := workspace.NewService(deps.Postgres)
	const bytesPerGB int64 = 1024 * 1024 * 1024
	billingService := billing.NewService(deps.Postgres, billing.Policy{
		ProfessionalAnnualPriceCents:    cfg.Billing.ProfessionalAnnualPriceCents,
		ProfessionalDefaultMonths:       cfg.Billing.ProfessionalDefaultMonths,
		BaseHistoryDays:                 cfg.Billing.BaseHistoryDays,
		BaseExportDays:                  cfg.Billing.BaseExportDays,
		MonthlyDownloadLimitBytes:       cfg.Billing.MonthlyDownloadLimitGB * bytesPerGB,
		TrafficPackSizeBytes:            cfg.Billing.TrafficPackSizeGB * bytesPerGB,
		TrafficPackPriceCents:           cfg.Billing.TrafficPackPriceCents,
		ExpiryNoticeDays:                cfg.Billing.ExpiryNoticeDays,
		DownloadUsageWarningPercentages: cfg.Billing.DownloadUsageWarningPercentages,
	})
	billingService.SetSettings(settingsService, cfg.Billing.Enabled)
	permissionChecker := permission.NewChecker(sqlc.New(deps.Postgres))
	permissionCatalogService := permission.NewCatalogService(deps.Postgres)
	auditService := audit.NewService(deps.Postgres)
	systemAdminService := systemadmin.NewService(deps.Postgres)
	systemAdminHandler := systemadmin.NewHandler(systemAdminService, auditService)
	platformLogHandler := platformlog.NewHandler(deps.PlatformLogs, auditService)
	memberService := member.NewService(deps.Postgres)
	accessGrantService := accessgrant.NewService(deps.Postgres)
	projectService := project.NewService(deps.Postgres)
	siteService := site.NewService(deps.Postgres)
	deviceService := device.NewService(deps.Postgres)
	deviceClaimService := deviceclaim.NewService(deps.Postgres, cfg.Auth.JWTSecret)
	cameraService := camera.NewService(deps.Postgres, cfg.Ezviz)
	dataStreamService := datastream.NewService(deps.Postgres)
	computedStreamService := computedstream.NewService(deps.Postgres)
	objectSigner := objectstore.NewSigner(cfg.ObjectStore, cfg.Auth.JWTSecret)
	thcpnLogSigner := objectstore.NewSigner(cfg.THCPNLogObjectStore, cfg.Auth.JWTSecret)
	objectStore := objectstore.NewStore(cfg.ObjectStore)
	loRaWANV2ObjectStore := objectstore.NewStore(cfg.LoRaWANV2ObjectStore)
	thcpnFirmwareObjectStore := objectstore.NewStore(cfg.THCPNLogObjectStore)
	carbonFirmwareObjectStore := objectstore.NewStore(cfg.CarbonObjectStore)
	loginVisualHandler := loginvisual.NewHandler(loginvisual.NewService(deps.Postgres, objectStore))
	dataSourceService := datasource.NewService(deps.Postgres, objectStore)
	firmwareService := firmware.NewService(deps.Postgres, dataSourceService, map[string]firmware.ArtifactStore{
		"lorawan_v2": {Store: loRaWANV2ObjectStore, PublicURLPrefix: cfg.LoRaWANV2ObjectStore.PublicURLPrefix},
		"thcpn":      {Store: thcpnFirmwareObjectStore, PublicURLPrefix: cfg.THCPNLogObjectStore.PublicURLPrefix},
		"carbon":     {Store: carbonFirmwareObjectStore, PublicURLPrefix: cfg.CarbonObjectStore.PublicURLPrefix},
	})
	if billingService != nil {
		dataSourceService.SetBilling(billingService)
	}
	telemetryService := telemetry.NewService(deps.Postgres, dataSourceService, datasource.NewRuntime(nil, deps.Postgres), cfg.QueryLimits, computedStreamService)
	if billingService != nil {
		telemetryService.SetBilling(billingService)
	}
	openAPIService := openapiaccess.NewService(deps.Postgres, billingService)
	datasetService := dataset.NewService(deps.Postgres, dataset.QueryDependencies{
		DataSources: dataSourceService,
		Runtime:     datasource.NewRuntime(nil, deps.Postgres),
		Limits:      cfg.QueryLimits,
		Telemetry:   telemetryService,
	})
	objectHandler := objectstore.NewHandler(objectStore, objectSigner)
	deviceProfileService := deviceprofile.NewService(deps.Postgres, objectStore, objectSigner, func(ctx context.Context, deviceID uuid.UUID) (deviceprofile.SourceLocation, bool, error) {
		locations, err := dataSourceService.LiveDeviceLocations(ctx, []uuid.UUID{deviceID})
		if err != nil {
			return deviceprofile.SourceLocation{}, false, err
		}
		location, found := locations[deviceID]
		return deviceprofile.SourceLocation{Latitude: location.Latitude, Longitude: location.Longitude}, found, nil
	})
	deviceClassificationService := deviceclassification.NewService(deps.Postgres, func(ctx context.Context, deviceIDs []uuid.UUID) (map[uuid.UUID]deviceclassification.SourceLocation, error) {
		locations, err := dataSourceService.LiveDeviceLocations(ctx, deviceIDs)
		if err != nil {
			return nil, err
		}
		result := make(map[uuid.UUID]deviceclassification.SourceLocation, len(locations))
		for deviceID, location := range locations {
			result[deviceID] = deviceclassification.SourceLocation{
				Latitude: location.Latitude, Longitude: location.Longitude, AltitudeM: location.AltitudeM,
			}
		}
		return result, nil
	})
	mediaService := media.NewService(deps.Postgres, dataSourceService, datasource.NewRuntime(nil, deps.Postgres), objectSigner, cfg.QueryLimits, objectStore)
	if billingService != nil {
		mediaService.SetBilling(billingService)
	}
	wallboardService := wallboard.NewService(deps.Postgres, telemetryService, mediaService, dataSourceService)
	if err := wallboardService.Sync(context.Background()); err != nil {
		return err
	}
	publicDeviceService := publicdevice.NewService(deps.Postgres)
	exportService := export.NewService(deps.Postgres, objectSigner, cfg.Export)
	if billingService != nil {
		exportService.SetBilling(billingService)
	}
	processingService := processing.NewService(deps.Postgres, processing.NewClient(cfg.Processing.ProcessorURL), objectSigner)
	processingService.SetBilling(billingService, objectStore)
	notificationService := notification.NewService(deps.Postgres)
	var alertGate alerting.ProfessionalGate
	if billingService != nil {
		alertGate = billingService
	}
	alertService := alerting.NewService(deps.Postgres, alertGate)
	tokenManager := auth.NewTokenManager(cfg.Auth.JWTSecret, time.Duration(cfg.Auth.AccessTokenTTLMinutes)*time.Minute)
	smsSender, err := newSMSSender(cfg.SMS, deps.Logger)
	if err != nil {
		return err
	}
	smsCodeStore := auth.NewSMSCodeStore(deps.Redis, cfg.Auth.JWTSecret, cfg.SMS)
	emailSender, err := newEmailSender(cfg.Email, deps.Logger)
	if err != nil {
		return err
	}
	emailCodeStore := auth.NewEmailCodeStore(deps.Redis, cfg.Auth.JWTSecret, cfg.Email)
	authService := auth.NewService(deps.Postgres, tokenManager, smsCodeStore, smsSender, emailCodeStore, emailSender, cfg.Auth, cfg.SMS, cfg.Email)
	lite := cfg.Deployment.Lite()
	defaultWorkspaceID := cfg.Deployment.DefaultWorkspaceUUID()
	adminUserService := adminuser.NewService(deps.Postgres, cfg.Auth.Password)
	if lite && defaultWorkspaceID != uuid.Nil {
		adminUserService.SetDefaultWorkspaceID(defaultWorkspaceID)
	}
	demoShowcaseService := demoshowcase.NewService(deps.Postgres, cfg.Auth.Password)
	adminTokenManager := auth.NewTokenManager(cfg.Auth.AdminJWTSecret, time.Duration(cfg.Auth.AccessTokenTTLMinutes)*time.Minute)
	adminAuthService := adminauth.NewService(deps.Postgres, adminTokenManager, time.Duration(cfg.Auth.AccessTokenTTLMinutes)*time.Minute, time.Duration(cfg.Auth.RefreshTokenTTLDays)*24*time.Hour, cfg.Auth.Password)

	authHandler := auth.NewHandler(authService, auditService)
	adminUserHandler := adminuser.NewHandler(adminUserService, auditService)
	demoShowcaseHandler := demoshowcase.NewHandler(demoShowcaseService, auditService)
	adminAuthHandler := adminauth.NewHandler(adminAuthService)
	userHandler := user.NewHandler(userService, auditService)
	workspaceHandler := workspace.NewHandlerWithChecker(workspaceService, permissionChecker, auditService)
	var billingHandler *billing.Handler
	if billingService != nil {
		billingHandler = billing.NewHandler(billingService, permissionChecker, auditService)
	}
	memberHandler := member.NewHandler(memberService, permissionChecker, auditService)
	accessGrantHandler := accessgrant.NewHandler(accessGrantService, permissionChecker, auditService)
	permissionCatalogHandler := permission.NewCatalogHandler(permissionCatalogService)
	auditHandler := audit.NewHandler(auditService, permissionChecker, func(c *gin.Context) (uuid.UUID, bool) {
		actor, ok := auth.ActorFromContext(c)
		if !ok {
			return uuid.Nil, false
		}
		return actor.UserID, true
	}, func(c *gin.Context) bool {
		actor, ok := auth.ActorFromContext(c)
		return ok && actor.IsSystemAdmin
	})
	projectHandler := project.NewHandler(projectService, permissionChecker, auditService)
	siteHandler := site.NewHandler(siteService, permissionChecker, auditService)
	deviceHandler := device.NewHandler(deviceService, permissionChecker, auditService)
	deviceProfileHandler := deviceprofile.NewHandler(deviceProfileService, permissionChecker, auditService)
	deviceClassificationHandler := deviceclassification.NewHandler(deviceClassificationService, permissionChecker, auditService)
	cameraHandler := camera.NewHandler(cameraService, permissionChecker, auditService)
	dataStreamHandler := datastream.NewHandler(dataStreamService, permissionChecker, auditService)
	computedStreamHandler := computedstream.NewHandler(computedStreamService, permissionChecker, auditService)
	datasetHandler := dataset.NewHandler(datasetService, permissionChecker, auditService)
	dataSourceHandler := datasource.NewHandler(dataSourceService, permissionChecker, auditService)
	dataSourceHandler.SetSIMAccount(settingsService.SIMCredentials)
	firmwareHandler := firmware.NewHandler(firmwareService, auditService)
	deviceClaimHandler := deviceclaim.NewHandler(deviceClaimService, permissionChecker, auditService)
	dataSourceHandler.SetClaimCredentialEnsurer(deviceClaimService)
	dataSourceHandler.SetTHCPNLogSigner(thcpnLogSigner)
	dataSourceHandler.SetLoRaWANV2LogSigner(objectstore.NewSigner(cfg.LoRaWANV2ObjectStore, cfg.Auth.JWTSecret))
	telemetryHandler := telemetry.NewHandler(telemetryService, permissionChecker)
	openAPIHandler := openapiaccess.NewHandler(openAPIService, telemetryService, exportService, dataSourceService, mediaService, permissionChecker, auditService, cfg.Auth.JWTSecret)
	mediaHandler := media.NewHandler(mediaService, permissionChecker, auditService)
	publicDeviceHandler := publicdevice.NewHandler(publicDeviceService, telemetryService, mediaService, permissionChecker, auditService, deps.Redis, cfg.Auth.JWTSecret)
	exportHandler := export.NewHandler(exportService, permissionChecker, auditService)
	exportHandler.SetDeviceClaimService(deviceClaimService)
	processingHandler := processing.NewHandler(processingService, permissionChecker, billingService, auditService)
	processingHandler.ConfigurePreview(mediaService, cfg.Auth.JWTSecret)
	processingHandler.SetQueryLimits(cfg.QueryLimits)
	wallboardHandler := wallboard.NewHandler(wallboardService, permissionChecker)
	notificationHandler := notification.NewHandler(notificationService)
	alertHandler := alerting.NewHandler(alertService, permissionChecker, auditService)
	dashboardService := dashboard.NewService(deps.Postgres, deviceService, permissionChecker, dataSourceService, deps.Redis)
	dashboardHandler := dashboard.NewHandler(dashboardService)
	if taskClient := task.NewClient(deps.Redis); taskClient != nil {
		exportHandler.SetJobEnqueuer(taskClient)
		dataSourceService.SetSyncQueue(taskClient)
	}
	authMiddleware := auth.Middleware(userService, auth.MiddlewareConfig{
		TokenManager:         tokenManager,
		RevocationChecker:    authService,
		DevUserHeaderEnabled: cfg.Auth.DevUserHeaderEnabled,
	})

	api := router.Group("/api/v1")
	api.Use(settingsMiddleware(settingsService))
	api.GET("/objects/download", objectHandler.Download)
	api.POST("/auth/sms/send", liteGate(lite, authHandler.SendSMS))
	api.GET("/auth/login-visuals", liteGate(lite, loginVisualHandler.List))
	api.GET("/auth/login-visuals/:visual_id", liteGate(lite, loginVisualHandler.Open))
	api.POST("/auth/sms/login", liteGate(lite, authHandler.LoginWithSMS))
	api.POST("/auth/sms/register", liteGate(lite, authHandler.RegisterWithSMS))
	api.POST("/auth/password/register", liteGate(lite, authHandler.RegisterWithPassword))
	api.POST("/auth/password/login", authHandler.LoginWithPassword)
	api.POST("/auth/demo/login", liteGate(lite, authHandler.LoginDemoWithPassword))
	api.POST("/auth/password/reset/send", liteGate(lite, authHandler.SendPasswordResetSMS))
	api.POST("/auth/password/reset", liteGate(lite, authHandler.ResetPassword))
	api.POST("/auth/password/complete-initial", authHandler.CompleteInitialPassword)
	api.POST("/auth/refresh", authHandler.Refresh)
	api.POST("/admin/auth/password/login", adminAuthHandler.Login)
	api.GET("/public/devices/:public_slug", liteGate(lite, publicDeviceHandler.GetPublic))
	api.POST("/public/devices/:public_slug/unlock", liteGate(lite, publicDeviceHandler.Unlock))
	api.GET("/public/devices/:public_slug/telemetry", liteGate(lite, publicDeviceHandler.Telemetry))
	api.GET("/public/devices/:public_slug/images", liteGate(lite, publicDeviceHandler.Images))
	api.GET("/device-claims/:claim_slug", liteGate(lite, deviceClaimHandler.PublicEntry))
	api.POST("/admin/auth/refresh", adminAuthHandler.Refresh)
	api.GET("/open/devices/:device_id/telemetry", openAPIHandler.QueryTelemetry)
	api.GET("/open/devices/:device_id/telemetry/raw", openAPIHandler.RawTelemetry)
	api.GET("/open/devices/:device_id/latest", openAPIHandler.Latest)
	api.GET("/open/devices/:device_id/nodes", openAPIHandler.Nodes)
	api.GET("/open/devices/:device_id/runtime", openAPIHandler.Runtime)
	api.GET("/open/devices/:device_id/telemetry/incremental", openAPIHandler.Incremental)
	api.GET("/open/devices", openAPIHandler.ListDevices)
	api.GET("/open/devices/:device_id", openAPIHandler.GetDevice)
	api.GET("/open/devices/:device_id/data-streams", openAPIHandler.ListDataStreams)
	api.GET("/open/devices/:device_id/media", openAPIHandler.ListMedia)
	api.GET("/open/media/download", openAPIHandler.DownloadMedia)
	api.GET("/open/devices/:device_id/carbon/overview", openAPIHandler.CarbonOverview)
	api.GET("/open/devices/:device_id/carbon/flux", openAPIHandler.CarbonFlux)
	api.GET("/open/devices/:device_id/carbon/periods", openAPIHandler.CarbonPeriods)
	api.GET("/open/devices/:device_id/carbon/period", openAPIHandler.CarbonPeriod)
	api.GET("/open/docs", openAPIHandler.Docs)
	api.GET("/open/openapi.yaml", openAPIHandler.Spec)
	api.GET("/open/exports/:export_job_id/download", openAPIHandler.DownloadExport)
	if cfg.Auth.DevRegisterEnabled {
		api.POST("/auth/register", userHandler.Register)
	} else {
		api.POST("/auth/register", func(c *gin.Context) {
			httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "dev registration is disabled"))
		})
	}

	authed := api.Group("")
	authed.Use(authMiddleware, demoDeviceAccess)
	authed.GET("/workspaces/:workspace_id/demo-devices", liteGate(lite, demoShowcaseHandler.MyDevices))
	authed.PUT("/workspaces/:workspace_id/demo-devices/:device_id", liteGate(lite, demoShowcaseHandler.MyDevices))
	authed.DELETE("/workspaces/:workspace_id/demo-devices/:device_id", liteGate(lite, demoShowcaseHandler.MyDevices))
	authed.POST("/auth/logout", authHandler.Logout)
	authed.GET("/notifications", notificationHandler.List)
	authed.POST("/notifications/read-all", notificationHandler.ReadAll)
	authed.POST("/notifications/:id/read", notificationHandler.Read)
	authed.GET("/announcements", notificationHandler.Announcements)
	authed.POST("/announcements/:id/read", notificationHandler.ReadAnnouncement)
	authed.GET("/auth/sessions", authHandler.ListSessions)
	authed.DELETE("/auth/sessions/:session_id", authHandler.RevokeSession)
	authed.POST("/auth/email/send", liteGate(lite, authHandler.SendEmailVerification))
	authed.POST("/auth/email/verify", liteGate(lite, authHandler.VerifyEmail))
	authed.GET("/auth/mfa", authHandler.MFAStatus)
	authed.POST("/auth/mfa/totp/setup", authHandler.SetupTOTP)
	authed.POST("/auth/mfa/totp/enable", authHandler.EnableTOTP)
	authed.DELETE("/auth/mfa/totp", authHandler.DisableTOTP)
	authed.GET("/me", userHandler.Me)
	authed.POST("/device-claims/resolve", liteGate(lite, deviceClaimHandler.Resolve))
	authed.POST("/device-claims/claim", liteGate(lite, deviceClaimHandler.Claim))
	authed.PATCH("/me", userHandler.UpdateMe)
	authed.POST("/auth/password/change", authHandler.ChangePassword)
	authed.GET("/workspaces", workspaceHandler.List)
	authed.GET("/workspaces/:workspace_id/dashboard", dashboardHandler.Get)
	authed.POST("/workspaces", liteGate(lite, workspaceHandler.Create))
	authed.PATCH("/workspaces/:workspace_id", workspaceHandler.UpdateName)
	if billingHandler != nil {
		authed.POST("/workspaces/:workspace_id/traffic/images", liteGate(lite, billingHandler.ReportImageUsage))
		authed.GET("/workspaces/:workspace_id/billing", liteGate(lite, billingHandler.Get))
	}
	authed.GET("/workspaces/:workspace_id/api-keys", openAPIHandler.List)
	authed.GET("/workspaces/:workspace_id/alert-rules", liteGate(lite, alertHandler.ListRules))
	authed.POST("/workspaces/:workspace_id/alert-rules", liteGate(lite, alertHandler.CreateRule))
	authed.PATCH("/workspaces/:workspace_id/alert-rules/:rule_id", liteGate(lite, alertHandler.UpdateRule))
	authed.DELETE("/workspaces/:workspace_id/alert-rules/:rule_id", liteGate(lite, alertHandler.DeleteRule))
	authed.GET("/workspaces/:workspace_id/alert-events", liteGate(lite, alertHandler.ListEvents))
	authed.POST("/workspaces/:workspace_id/alert-events/:event_id/acknowledge", liteGate(lite, alertHandler.Acknowledge))
	authed.POST("/workspaces/:workspace_id/api-keys", openAPIHandler.Create)
	authed.DELETE("/workspaces/:workspace_id/api-keys/:key_id", openAPIHandler.Revoke)
	authed.GET("/permissions/catalog", permissionCatalogHandler.Catalog)
	authed.GET("/device-taxonomy/catalog", deviceClassificationHandler.Catalog)
	authed.GET("/product-catalog", deviceClassificationHandler.ProductCatalog)
	authed.GET("/wallboard-templates", wallboardHandler.Templates)
	authed.GET("/wallboard-templates/:code/preview", wallboardHandler.Preview)
	admin := api.Group("/admin")
	admin.Use(adminauth.Middleware(adminTokenManager, adminAuthService))
	registerSystemSettings(api, admin, settingsService, auditService)
	if !lite {
		(&assistant.Service{DB: deps.Postgres, Settings: settingsService, Permissions: permissionChecker, Devices: deviceService, Streams: dataStreamService, Data: telemetryService, Sources: dataSourceService, Dashboard: dashboardService, Limits: cfg.QueryLimits}).Register(admin, authed)
	}
	admin.Use(func(c *gin.Context) {
		phase := c.DefaultQuery("data_phase", observation.All)
		if phase != observation.All && phase != observation.Formal && phase != observation.Testing {
			c.AbortWithStatusJSON(400, gin.H{"error": "invalid data_phase"})
			return
		}
		c.Request = c.Request.WithContext(observation.WithPhase(c.Request.Context(), phase))
		c.Next()
	})
	adminAtlas := wallboard.NewAdminHandler(wallboardService)
	admin.GET("/wallboard-options", adminAtlas.ScopeOptions)
	admin.GET("/wallboards", adminAtlas.List)
	admin.POST("/wallboards", adminAtlas.Create)
	admin.GET("/wallboards/:id", adminAtlas.Get)
	admin.PUT("/wallboards/:id", adminAtlas.Update)
	admin.DELETE("/wallboards/:id", adminAtlas.Delete)
	admin.GET("/me", adminAuthHandler.Me)
	admin.GET("/queues", adminQueues(deps.Redis))
	admin.GET("/announcements", liteGate(lite, notificationHandler.AdminListAnnouncements))
	admin.POST("/announcements", liteGate(lite, notificationHandler.AdminCreateAnnouncement))
	admin.PATCH("/announcements/:id/status", liteGate(lite, notificationHandler.AdminSetAnnouncementStatus))
	admin.POST("/notifications", liteGate(lite, notificationHandler.AdminSend))
	admin.GET("/users", adminUserHandler.List)
	admin.POST("/login-visuals", liteGate(lite, loginVisualHandler.Upload))
	admin.DELETE("/login-visuals/:visual_id", liteGate(lite, loginVisualHandler.Delete))
	admin.GET("/demo-device-pool", liteGate(lite, demoShowcaseHandler.AdminPool))
	admin.PUT("/demo-device-pool/:device_id", liteGate(lite, demoShowcaseHandler.AdminPool))
	admin.DELETE("/demo-device-pool/:device_id", liteGate(lite, demoShowcaseHandler.AdminPool))
	admin.GET("/demo-accounts", liteGate(lite, demoShowcaseHandler.List))
	admin.POST("/demo-accounts", liteGate(lite, demoShowcaseHandler.Create))
	admin.GET("/demo-accounts/:user_id", liteGate(lite, demoShowcaseHandler.Get))
	admin.PATCH("/demo-accounts/:user_id", liteGate(lite, demoShowcaseHandler.Update))
	admin.POST("/demo-accounts/:user_id/reset-password", liteGate(lite, demoShowcaseHandler.ResetPassword))
	admin.GET("/demo-accounts/:user_id/devices", liteGate(lite, demoShowcaseHandler.Devices))
	admin.GET("/demo-accounts/:user_id/pool-selection", liteGate(lite, demoShowcaseHandler.AdminPoolSelection))
	admin.POST("/demo-accounts/:user_id/pool-selection", liteGate(lite, demoShowcaseHandler.AdminPoolSelection))
	admin.PUT("/demo-accounts/:user_id/devices/:device_id", liteGate(lite, demoShowcaseHandler.Add))
	admin.DELETE("/demo-accounts/:user_id/devices/:device_id", liteGate(lite, demoShowcaseHandler.Remove))
	admin.GET("/administrators", systemAdminHandler.List)
	admin.POST("/administrators", systemAdminHandler.Create)
	admin.PATCH("/administrators/:admin_id/status", systemAdminHandler.Status)
	admin.POST("/administrators/:admin_id/unlock", systemAdminHandler.Unlock)
	admin.POST("/administrators/:admin_id/sessions/revoke-all", systemAdminHandler.RevokeSessions)
	admin.POST("/administrators/:admin_id/temporary-password", systemAdminHandler.ResetPassword)
	admin.POST("/users", adminUserHandler.Create)
	admin.GET("/users/:user_id", adminUserHandler.Get)
	admin.PATCH("/users/:user_id", adminUserHandler.Update)
	admin.PATCH("/users/:user_id/status", adminUserHandler.Status)
	admin.POST("/users/:user_id/sessions/revoke-all", adminUserHandler.RevokeAllSessions)
	admin.POST("/users/:user_id/unlock", adminUserHandler.Unlock)
	admin.DELETE("/users/:user_id/mfa", adminUserHandler.ResetMFA)
	admin.POST("/users/:user_id/temporary-password", adminUserHandler.TemporaryPassword)
	admin.DELETE("/users/:user_id", adminUserHandler.Delete)
	admin.GET("/users/:user_id/deletion-check", adminUserHandler.DeletionCheck)
	admin.GET("/users/:user_id/bound-devices", workspaceHandler.AdminBoundDevices)
	admin.GET("/workspaces/:workspace_id/bound-devices", workspaceHandler.AdminBoundDevices)
	admin.GET("/users/:user_id/workspaces", adminUserHandler.Workspaces)
	admin.GET("/users/:user_id/sessions", adminUserHandler.Sessions)
	admin.GET("/users/:user_id/activity", adminUserHandler.Activity)
	admin.POST("/auth/logout", adminAuthHandler.Logout)
	admin.POST("/auth/password/change", adminAuthHandler.ChangePassword)
	admin.GET("/permissions/catalog", permissionCatalogHandler.Catalog)
	admin.GET("/workspaces", workspaceHandler.AdminList)
	admin.GET("/workspaces/:workspace_id", workspaceHandler.AdminGet)
	admin.PATCH("/workspaces/:workspace_id/status", workspaceHandler.RequireAdminReason(), workspaceHandler.AdminUpdateStatus)
	admin.POST("/workspaces/:workspace_id/transfer-owner", workspaceHandler.RequireAdminReason(), workspaceHandler.AdminTransferOwner)
	if billingHandler != nil {
		admin.GET("/workspaces/:workspace_id/billing", liteGate(lite, billingHandler.AdminGet))
		admin.GET("/traffic", liteGate(lite, billingHandler.AdminTraffic))
		admin.GET("/billing/workspaces", liteGate(lite, billingHandler.AdminRisks))
		admin.GET("/workspaces/:workspace_id/billing/history", liteGate(lite, billingHandler.AdminHistory))
		admin.POST("/workspaces/:workspace_id/billing/entitlements", liteGate(lite, workspaceHandler.RequireAdminReason()), liteGate(lite, billingHandler.AdminEntitlement))
		admin.POST("/workspaces/:workspace_id/billing/entitlements/:grant_id/revoke", liteGate(lite, workspaceHandler.RequireAdminReason()), liteGate(lite, billingHandler.AdminEntitlement))
		admin.POST("/workspaces/:workspace_id/billing/grants", liteGate(lite, workspaceHandler.RequireAdminReason()), liteGate(lite, billingHandler.AdminGrantProfessional))
		admin.POST("/workspaces/:workspace_id/billing/traffic-packs", liteGate(lite, workspaceHandler.RequireAdminReason()), liteGate(lite, billingHandler.AdminAddTrafficPack))
	}
	admin.GET("/projects", projectHandler.AdminList)
	admin.GET("/sites", siteHandler.AdminList)
	admin.GET("/sites/:site_id/environment", deviceClassificationHandler.AdminGetSite)
	admin.PATCH("/sites/:site_id/environment", deviceClassificationHandler.AdminUpdateSite)
	admin.GET("/metadata/device-capabilities", deviceHandler.AdminListCapabilityDefinitions)
	admin.GET("/metadata/device-taxonomy", deviceClassificationHandler.AdminCatalog)
	admin.POST("/metadata/device-taxonomy", deviceClassificationHandler.AdminUpsertTerm)
	admin.DELETE("/metadata/device-taxonomy/:term_id", deviceClassificationHandler.AdminDeleteTerm)
	admin.GET("/metadata/product-catalog", deviceClassificationHandler.AdminProductCatalog)
	admin.POST("/metadata/product-series", deviceClassificationHandler.AdminUpsertProductSeries)
	admin.DELETE("/metadata/product-series/:series_id", deviceClassificationHandler.AdminDeleteProductSeries)
	admin.POST("/metadata/product-models", deviceClassificationHandler.AdminUpsertProductModel)
	admin.DELETE("/metadata/product-models/:model_id", deviceClassificationHandler.AdminDeleteProductModel)
	admin.POST("/metadata/device-capabilities", deviceHandler.AdminCreateCapabilityDefinition)
	admin.PATCH("/metadata/device-capabilities/:code", deviceHandler.AdminUpdateCapabilityDefinition)
	admin.GET("/metadata/system-roles", deviceHandler.AdminListSystemRoles)
	admin.PATCH("/metadata/system-roles/:code", deviceHandler.AdminUpdateSystemRole)
	autoAssign := liteAutoAssignMiddleware(deps.Postgres, defaultWorkspaceID)
	admin.POST("/cameras", autoAssign, cameraHandler.AdminCreate)
	admin.GET("/cameras/:device_id", cameraHandler.AdminGet)
	admin.PATCH("/cameras/:device_id", cameraHandler.AdminUpdate)
	admin.GET("/devices", deviceHandler.AdminListSystemAssets)
	admin.POST("/devices/export", exportHandler.AdminDownloadDeviceInventory)
	admin.GET("/device-map", deviceClassificationHandler.AdminMap)
	inspectionService := &inspection.Service{DB: deps.Postgres}
	admin.GET("/device-inspection", inspectionService.Overview)
	admin.GET("/device-inspection/summary", inspectionService.Summary)
	admin.GET("/devices/:device_id/history", inspectionService.History)
	gateDeviceWrite := deviceWriteGate(deps.Postgres)
	admin.GET("/device-inspection/devices", inspectionService.Devices)
	admin.GET("/device-inspection/events", inspectionService.Events)
	admin.GET("/device-inspection/engineers", inspectionService.Engineers)
	admin.POST("/device-inspection/actions", inspectionService.FollowUp)
	admin.GET("/device-inspection/templates", inspectionService.ListTemplates)
	admin.GET("/device-inspection/metrics", inspectionService.Metrics)
	admin.PUT("/device-inspection/templates", inspectionService.SaveTemplate)
	admin.POST("/devices/environment/bulk", deviceClassificationHandler.AdminBulkUpdate)
	admin.POST("/device-claims/ensure", deviceClaimHandler.AdminEnsureAll)
	admin.GET("/devices/:device_id/claim-credential", deviceClaimHandler.AdminCredential)
	admin.POST("/devices/:device_id/claim-credential/printed", deviceClaimHandler.AdminMarkPrinted)
	admin.PATCH("/devices/:device_id", deviceHandler.AdminUpdate)
	admin.GET("/devices/:device_id/deletion", dataSourceHandler.AdminDeviceDeletion)
	admin.DELETE("/devices/:device_id/deletion", dataSourceHandler.AdminDeviceDeletion)
	admin.GET("/devices/:device_id/environment", deviceClassificationHandler.AdminGet)
	admin.PATCH("/devices/:device_id/environment", deviceClassificationHandler.AdminUpdate)
	admin.GET("/devices/:device_id/lifecycle", deviceHandler.AdminLifecycle)
	admin.PATCH("/devices/:device_id/lifecycle", deviceHandler.AdminUpdateLifecycle)
	admin.GET("/devices/:device_id/capabilities", deviceHandler.AdminCapabilities)
	admin.PATCH("/devices/:device_id/capabilities", deviceHandler.AdminUpdateCapabilities)
	admin.POST("/devices/:device_id/capabilities", deviceHandler.AdminUpdateCapabilities)
	admin.GET("/devices/:device_id/config", dataSourceHandler.AdminGetDeviceConfig)
	admin.GET("/devices/:device_id/config/history", dataSourceHandler.AdminConfigHistory)
	admin.POST("/devices/:device_id/config/resync", gateDeviceWrite, dataSourceHandler.AdminReconcileDeviceConfig)
	admin.GET("/devices/:device_id/source-config/:config_kind", dataSourceHandler.AdminDeviceSourceConfig)
	admin.GET("/devices/:device_id/lorawan-v2/connection", dataSourceHandler.AdminLoRaWANV2Connection)
	admin.GET("/devices/:device_id/lorawan-v2/activity", dataSourceHandler.AdminLoRaWANV2Activity)
	authed.GET("/devices/:device_id/lorawan-v2/connection", dataSourceHandler.DeviceLoRaWANV2Connection)
	authed.GET("/devices/:device_id/lorawan-v2/activity", dataSourceHandler.DeviceLoRaWANV2Activity)
	admin.GET("/devices/:device_id/sim-usage", dataSourceHandler.AdminSIMUsage)
	admin.GET("/devices/:device_id/lorawan-v2/info", dataSourceHandler.AdminDeviceLoRaWANV2Info)
	authed.GET("/devices/:device_id/lorawan-v2/info", dataSourceHandler.DeviceLoRaWANV2Info)
	admin.GET("/devices/:device_id/nodes/:node_index/time-config", dataSourceHandler.AdminDeviceLoRaWANV2TimeConfig)
	admin.GET("/devices/:device_id/nodes/:node_index/time-configs", dataSourceHandler.AdminDeviceLoRaWANV2TimeConfig)
	admin.GET("/devices/:device_id/nodes/:node_index/time-configs/:config_id", dataSourceHandler.AdminDeviceLoRaWANV2TimeConfig)
	authed.GET("/devices/:device_id/nodes/:node_index/time-config", dataSourceHandler.DeviceLoRaWANV2TimeConfig)
	authed.PATCH("/devices/:device_id/nodes/:node_index/time-config", gateDeviceWrite, dataSourceHandler.UpdateDeviceLoRaWANV2TimeConfig)
	authed.POST("/devices/:device_id/nodes/:node_index/time-config", gateDeviceWrite, dataSourceHandler.UpdateDeviceLoRaWANV2TimeConfig)
	authed.GET("/devices/:device_id/nodes/:node_index/time-configs", dataSourceHandler.DeviceLoRaWANV2TimeConfig)
	authed.GET("/devices/:device_id/nodes/:node_index/time-configs/:config_id", dataSourceHandler.DeviceLoRaWANV2TimeConfig)
	admin.POST("/devices/:device_id/source-config/:config_kind", gateDeviceWrite, dataSourceHandler.AdminDeviceSourceConfig)
	admin.POST("/data-sources/:data_source_id/sync", autoAssign, dataSourceHandler.AdminStartSourceSync)
	admin.GET("/source-operations/:operation_id", dataSourceHandler.AdminSourceOperation)
	admin.GET("/data-sources/:data_source_id/operations", dataSourceHandler.AdminSourceOperations)
	admin.POST("/devices/:device_id/config", gateDeviceWrite, dataSourceHandler.AdminUpdateDeviceConfig)
	admin.GET("/devices/:device_id/sensor-templates", dataSourceHandler.AdminListDeviceSensorTemplates)
	admin.GET("/sensor-templates", dataSourceHandler.AdminListSensorTemplates)
	admin.POST("/sensor-templates", dataSourceHandler.AdminCreateSensorTemplate)
	admin.POST("/sensor-templates/import", dataSourceHandler.AdminImportSensorTemplates)
	admin.GET("/sensor-templates/duplicates", dataSourceHandler.AdminDuplicateTemplates)
	admin.POST("/sensor-templates/merge", dataSourceHandler.AdminMergeTemplates)
	admin.GET("/sensor-templates/:template_id", dataSourceHandler.AdminGetSensorTemplate)
	admin.PUT("/sensor-templates/:template_id", dataSourceHandler.AdminUpdateSensorTemplate)
	admin.DELETE("/sensor-templates/:template_id", dataSourceHandler.AdminDeleteSensorTemplate)
	admin.GET("/devices/:device_id/attributes/latest", dataSourceHandler.AdminLatestTHCPNDeviceAttributes)
	admin.GET("/devices/:device_id/carbon/overview", dataSourceHandler.AdminCarbonOverview)
	admin.GET("/standard-metrics", dataStreamHandler.AdminStandards)
	admin.PUT("/standard-metrics/:code", dataStreamHandler.AdminSaveStandard)
	admin.GET("/stream-observations", dataStreamHandler.AdminFields)
	admin.PATCH("/stream-observations", dataStreamHandler.AdminSaveFields)
	admin.GET("/data-streams", dataStreamHandler.AdminList)
	admin.GET("/image-channels", dataStreamHandler.AdminChannels)
	admin.PATCH("/devices/:device_id/image-types", dataStreamHandler.AdminSetImageTypes)
	admin.GET("/data-streams/:data_stream_id/telemetry", telemetryHandler.AdminQueryDataStream)
	admin.GET("/devices/:device_id/runtime/history", telemetryHandler.AdminStatusHistory)
	admin.GET("/devices/:device_id/telemetry", telemetryHandler.AdminQueryDevice)
	admin.GET("/devices/:device_id/telemetry/earliest", telemetryHandler.AdminEarliestDeviceData)
	admin.GET("/devices/:device_id/media/images", mediaHandler.AdminListDeviceImages)
	admin.GET("/devices/:device_id/media", mediaHandler.AdminListDeviceMedia)
	admin.GET("/media/download", mediaHandler.AdminDownload)
	admin.DELETE("/media", mediaHandler.AdminDelete)
	admin.GET("/export-jobs", exportHandler.AdminList)
	admin.POST("/export-jobs", exportHandler.AdminCreate)
	admin.GET("/export-jobs/:export_job_id", exportHandler.AdminGet)
	admin.GET("/export-jobs/:export_job_id/download", exportHandler.AdminDownload)
	admin.GET("/devices/:device_id/gateway-details", deviceProfileHandler.GatewayDetails)
	admin.PUT("/devices/:device_id/gateway-details", deviceProfileHandler.SaveGatewayDetails)
	admin.GET("/devices/:device_id/observation-start", deviceProfileHandler.ObservationStarts)
	admin.PUT("/devices/:device_id/observation-start", deviceProfileHandler.SaveObservationStart)
	admin.GET("/devices/:device_id/installation", deviceProfileHandler.Installation)
	admin.PUT("/devices/:device_id/installation", deviceProfileHandler.SaveInstallation)
	admin.PATCH("/devices/:device_id/installation/delivery", deviceProfileHandler.UpdateDelivery)
	admin.GET("/devices/:device_id/maintenance-records", deviceProfileHandler.ListMaintenance)
	admin.POST("/devices/:device_id/maintenance-records", deviceProfileHandler.CreateMaintenance)
	admin.GET("/devices/:device_id/maintenance-records/:record_id/images/:image_number", deviceProfileHandler.MaintenanceImage)
	admin.GET("/devices/:device_id/profile", deviceProfileHandler.Get)
	admin.PATCH("/devices/:device_id/profile", deviceProfileHandler.Update)
	admin.PATCH("/devices/:device_id/profile/location", deviceProfileHandler.AdminLocation)
	admin.POST("/devices/:device_id/profile/images", deviceProfileHandler.Upload)
	admin.PATCH("/devices/:device_id/profile/images/:image_id", deviceProfileHandler.UpdateImage)
	admin.PUT("/devices/:device_id/profile/images/order", deviceProfileHandler.Reorder)
	admin.DELETE("/devices/:device_id/profile/images/:image_id", deviceProfileHandler.DeleteImage)
	admin.GET("/devices/:device_id/carbon/flux", dataSourceHandler.CarbonFlux)
	admin.GET("/devices/:device_id/carbon/periods", dataSourceHandler.CarbonPeriods)
	admin.GET("/devices/:device_id/carbon/periods/:period", dataSourceHandler.CarbonPeriod)
	admin.GET("/devices/:device_id/sampling-profile", dataSourceHandler.GetSamplingProfile)
	admin.PATCH("/devices/:device_id/sampling-profile", gateDeviceWrite, dataSourceHandler.UpdateSamplingProfile)
	admin.POST("/devices/:device_id/camera/live-session", cameraHandler.CreateLiveSession)
	admin.GET("/devices/runtime", dataSourceHandler.AdminTHCPNDeviceRuntime)
	admin.GET("/devices/:device_id/logs", dataSourceHandler.AdminListTHCPNDeviceLogs)
	admin.GET("/devices/:device_id/lorawan-v2/logs", dataSourceHandler.AdminListDeviceLoRaWANV2GatewayLogs)
	admin.GET("/devices/:device_id/lorawan-v2/context", dataSourceHandler.AdminGetDeviceLoRaWANV2Context)
	admin.GET("/devices/:device_id/logs/:log_uuid/preview", dataSourceHandler.AdminPreviewTHCPNDeviceLog)
	admin.GET("/devices/:device_id/logs/:log_uuid/download", dataSourceHandler.AdminDownloadTHCPNDeviceLog)
	admin.POST("/devices/:device_id/assignment", deviceHandler.AdminAssign)
	admin.DELETE("/devices/:device_id/assignment", deviceHandler.AdminUnassign)
	admin.POST("/devices/:device_id/calibrations", gateDeviceWrite, deviceHandler.AdminRequestCalibration)
	admin.POST("/devices/:device_id/firmware-upgrades", gateDeviceWrite, deviceHandler.AdminRequestFirmwareUpgrade)
	admin.POST("/firmware-releases", firmwareHandler.Create)
	admin.GET("/firmwares", firmwareHandler.ListFirmware)
	admin.POST("/firmwares", firmwareHandler.UploadFirmware)
	admin.PATCH("/firmwares/:firmware_id", firmwareHandler.ArchiveFirmware)
	admin.GET("/firmware-candidates", firmwareHandler.Candidates)
	admin.GET("/firmware-releases", firmwareHandler.List)
	admin.GET("/firmware-releases/:release_id", firmwareHandler.Get)
	admin.POST("/firmware-releases/:release_id/targets/:target_id/retry", firmwareHandler.Retry)
	admin.POST("/devices/:device_id/children", gateDeviceWrite, deviceHandler.AdminAddChild)
	admin.DELETE("/devices/:device_id/children/:child_device_id", deviceHandler.AdminRemoveChild)
	admin.GET("/data-sources", dataSourceHandler.AdminListDataSources)
	admin.POST("/data-sources", dataSourceHandler.AdminCreateDataSource)
	admin.PATCH("/data-sources/:data_source_id", dataSourceHandler.AdminUpdateDataSource)
	admin.POST("/data-sources/:data_source_id/devices", autoAssign, dataSourceHandler.AdminCreateSourceDevice)
	admin.POST("/data-sources/:data_source_id/devices/sync", autoAssign, dataSourceHandler.AdminRetrySourceDeviceSync)
	admin.POST("/data-sources/:data_source_id/thcpn-standard-station/devices", autoAssign, dataSourceHandler.AdminSyncTHCPNStandardStation)
	admin.POST("/data-sources/:data_source_id/thcpn-standard-station/devices/sync-all", autoAssign, dataSourceHandler.AdminSyncAllTHCPNDevices)
	admin.GET("/data-sources/:data_source_id/carbon-sink/devices", dataSourceHandler.AdminListCarbonDevices)
	admin.POST("/data-sources/:data_source_id/carbon-sink/devices", autoAssign, dataSourceHandler.AdminSyncCarbonDevice)
	admin.POST("/data-sources/:data_source_id/carbon-sink/devices/sync-all", autoAssign, dataSourceHandler.AdminSyncAllCarbonDevices)
	admin.POST("/data-sources/:data_source_id/thcpn-standard-station/gateways", autoAssign, dataSourceHandler.AdminSyncTHCPNGateway)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/nodes", dataSourceHandler.AdminLoRaWANNodeInventory)
	admin.POST("/data-sources/:data_source_id/lorawan-v2/nodes", dataSourceHandler.AdminLoRaWANNodeInventory)
	admin.PATCH("/data-sources/:data_source_id/lorawan-v2/nodes/:node_id", dataSourceHandler.AdminUpdateLoRaWANPhysicalNode)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/node-deletions", dataSourceHandler.AdminPendingPhysicalNodeDeletions)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/nodes/:node_sn/:node_id/deletion", dataSourceHandler.AdminPhysicalNodeDeletion)
	admin.DELETE("/data-sources/:data_source_id/lorawan-v2/nodes/:node_sn/:node_id/deletion", dataSourceHandler.AdminPhysicalNodeDeletion)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/node-gateways", dataSourceHandler.AdminLoRaWANNodeGateways)
	admin.POST("/lorawan-v2/nodes/csv-preview", dataSourceHandler.AdminPreviewLoRaWANNodeCSV)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/health", dataSourceHandler.AdminLoRaWANV2Health)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways", dataSourceHandler.AdminListLoRaWANV2Gateways)
	admin.POST("/data-sources/:data_source_id/lorawan-v2/gateways", dataSourceHandler.AdminCreateLoRaWANV2Gateway)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn", dataSourceHandler.AdminGetLoRaWANV2Gateway)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/firmwares", dataSourceHandler.AdminListLoRaWANV2Firmwares)
	admin.POST("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/firmwares", gateDeviceWrite, dataSourceHandler.AdminCreateLoRaWANV2Firmware)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/firmwares/:firmware_id", dataSourceHandler.AdminGetLoRaWANV2Firmware)
	admin.DELETE("/data-sources/:data_source_id/lorawan-v2/firmwares/:firmware_id", dataSourceHandler.AdminDeleteLoRaWANV2Firmware)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/configs", dataSourceHandler.AdminListLoRaWANV2GatewayConfigs)
	admin.POST("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/configs", gateDeviceWrite, dataSourceHandler.AdminCreateLoRaWANV2GatewayConfig)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/configs/:config_id", dataSourceHandler.AdminGetLoRaWANV2GatewayConfig)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/nodes/:node_index/sensor-configs", dataSourceHandler.AdminListLoRaWANV2NodeSensorConfigs)
	admin.POST("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/nodes/:node_index/sensor-configs", gateDeviceWrite, dataSourceHandler.AdminCreateLoRaWANV2NodeSensorConfig)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/nodes/:node_index/sensor-configs/latest", dataSourceHandler.AdminGetLatestLoRaWANV2NodeSensorConfig)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/nodes/:node_index/sensor-configs/:config_id", dataSourceHandler.AdminGetLoRaWANV2NodeSensorConfig)
	admin.POST("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/nodes/:node_index/time-config", gateDeviceWrite, dataSourceHandler.AdminCreateLoRaWANV2NodeTimeConfig)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/logs", dataSourceHandler.AdminListLoRaWANV2GatewayLogs)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/nodes/:node_index/data", dataSourceHandler.AdminListLoRaWANV2NodeData)
	admin.GET("/data-sources/:data_source_id/lorawan-v2/gateways/:gateway_sn/infos", dataSourceHandler.AdminListLoRaWANV2GatewayInfos)
	admin.GET("/workspaces/:workspace_id/members", memberHandler.List)
	admin.POST("/workspaces/:workspace_id/members", workspaceHandler.RequireAdminReason(), memberHandler.Add)
	admin.PATCH("/workspaces/:workspace_id/members/:member_id", workspaceHandler.RequireAdminReason(), memberHandler.UpdateRole)
	admin.DELETE("/workspaces/:workspace_id/members/:member_id", workspaceHandler.RequireAdminReason(), memberHandler.Remove)
	admin.GET("/access-grants", accessGrantHandler.ListGrants)
	admin.POST("/access-grants", workspaceHandler.TenantManagedOperation)
	admin.DELETE("/access-grants/:access_grant_id", workspaceHandler.RequireAdminReason(), accessGrantHandler.RevokeGrant)
	admin.GET("/invitations", accessGrantHandler.ListInvitations)
	admin.POST("/invitations", workspaceHandler.TenantManagedOperation)
	admin.DELETE("/invitations/:invitation_id", workspaceHandler.RequireAdminReason(), accessGrantHandler.RevokeInvitation)
	admin.GET("/audit-logs", auditHandler.List)
	admin.GET("/processing/processors", liteGate(lite, processingHandler.AdminProcessors))
	admin.GET("/processing/plans", liteGate(lite, processingHandler.AdminPlans))
	admin.POST("/processing/plans", liteGate(lite, processingHandler.AdminCreatePlan))
	admin.PUT("/processing/plans/:plan_id", liteGate(lite, processingHandler.AdminUpdatePlan))
	admin.POST("/processing/plans/:plan_id/publish", liteGate(lite, processingHandler.AdminPublishPlan))
	admin.POST("/processing/plans/:plan_id/disable", liteGate(lite, processingHandler.AdminDisablePlan))
	admin.GET("/platform-logs", platformLogHandler.List)
	admin.GET("/platform-logs/export", platformLogHandler.Export)
	admin.GET("/platform-logs/policy", platformLogHandler.Policy)
	admin.GET("/platform-logs/files", platformLogHandler.Files)
	admin.GET("/platform-logs/files/:file_name/download", platformLogHandler.DownloadFile)
	admin.GET("/platform-logs/:log_id", platformLogHandler.Get)
	admin.POST("/platform-logs/index/rebuild", platformLogHandler.Rebuild)
	admin.POST("/projects", workspaceHandler.TenantManagedOperation)
	admin.PATCH("/projects/:project_id", workspaceHandler.RequireAdminReason(), projectHandler.Update)
	admin.POST("/sites", workspaceHandler.TenantManagedOperation)
	admin.PATCH("/sites/:site_id", workspaceHandler.RequireAdminReason(), siteHandler.Update)
	authed.GET("/workspaces/:workspace_id/members", memberHandler.List)
	authed.POST("/workspaces/:workspace_id/members", memberHandler.Add)
	authed.PATCH("/workspaces/:workspace_id/members/:member_id", memberHandler.UpdateRole)
	authed.DELETE("/workspaces/:workspace_id/members/:member_id", memberHandler.Remove)
	authed.GET("/access-grants", accessGrantHandler.ListGrants)
	authed.POST("/access-grants", accessGrantHandler.CreateGrant)
	authed.GET("/access-grants/mine", accessGrantHandler.ListMyGrants)
	authed.DELETE("/access-grants/:access_grant_id", accessGrantHandler.RevokeGrant)
	authed.GET("/invitations", accessGrantHandler.ListInvitations)
	authed.POST("/invitations", accessGrantHandler.CreateInvitation)
	authed.GET("/invitations/mine", accessGrantHandler.ListMyInvitations)
	authed.POST("/invitations/:invitation_id/accept", accessGrantHandler.AcceptInvitation)
	authed.DELETE("/invitations/:invitation_id", accessGrantHandler.RevokeInvitation)
	authed.GET("/audit-logs", auditHandler.List)
	authed.GET("/workspaces/:workspace_id/wallboards", wallboardHandler.List)
	authed.POST("/workspaces/:workspace_id/wallboards", wallboardHandler.Create)
	authed.GET("/workspaces/:workspace_id/wallboards/:id", wallboardHandler.Get)
	authed.PUT("/workspaces/:workspace_id/wallboards/:id", wallboardHandler.Update)
	authed.DELETE("/workspaces/:workspace_id/wallboards/:id", wallboardHandler.Delete)
	authed.GET("/workspaces/:workspace_id/wallboards/:id/snapshot", wallboardHandler.Snapshot)
	authed.GET("/media/download", mediaHandler.Download)
	authed.DELETE("/media", mediaHandler.Delete)
	authed.GET("/export-jobs", exportHandler.List)
	authed.POST("/export-jobs", exportHandler.Create)
	authed.GET("/export-jobs/:export_job_id", exportHandler.Get)
	authed.GET("/export-jobs/:export_job_id/download", exportHandler.Download)
	authed.GET("/projects", projectHandler.List)
	authed.POST("/projects", projectHandler.Create)
	authed.GET("/projects/:project_id", projectHandler.Get)
	authed.PATCH("/projects/:project_id", projectHandler.Update)
	authed.GET("/sites", siteHandler.List)
	authed.POST("/sites", siteHandler.Create)
	authed.GET("/sites/:site_id", siteHandler.Get)
	authed.PATCH("/sites/:site_id", siteHandler.Update)
	authed.GET("/sites/:site_id/environment", deviceClassificationHandler.GetSite)
	authed.PATCH("/sites/:site_id/environment", deviceClassificationHandler.UpdateSite)
	authed.GET("/devices", deviceHandler.List)
	authed.GET("/device-map", deviceClassificationHandler.Map)
	admin.GET("/devices/:device_id/children", deviceHandler.AdminChildren)
	authed.GET("/devices/:device_id/children", deviceHandler.Children)
	admin.GET("/devices/:device_id/nodes", deviceHandler.AdminNodes)
	admin.GET("/devices/:device_id/nodes/runtime", dataSourceHandler.NodeRuntime)
	admin.GET("/devices/:device_id/lorawan-v2/auto-bind-recoveries", dataSourceHandler.AdminAutoBindRecoveries)
	admin.POST("/devices/:device_id/lorawan-v2/auto-bind-recoveries", gateDeviceWrite, dataSourceHandler.AdminAutoBindRecoveries)
	admin.POST("/devices/:device_id/lorawan-v2/node-discoveries/:discovery_id/ignore", gateDeviceWrite, dataSourceHandler.AdminIgnoreLoRaWANNodeDiscovery)
	admin.GET("/devices/:device_id/lorawan-v2/node-discoveries", dataSourceHandler.AdminLoRaWANNodeDiscoveries)
	admin.GET("/devices/:device_id/lorawan-v2/physical-nodes", dataSourceHandler.AdminLoRaWANPhysicalNodes)
	admin.POST("/devices/:device_id/lorawan-v2/physical-nodes", gateDeviceWrite, dataSourceHandler.AdminLoRaWANPhysicalNodes)
	admin.PATCH("/devices/:device_id/nodes/:node_index", deviceHandler.AdminRenameNode)
	admin.PATCH("/devices/:device_id/nodes/:node_index/location", deviceHandler.AdminNodeLocation)
	authed.PATCH("/devices/:device_id/nodes/:node_index/location", deviceHandler.NodeLocation)
	authed.PATCH("/devices/:device_id/nodes/:node_index", deviceHandler.RenameNode)
	authed.GET("/devices/:device_id/nodes", deviceHandler.Nodes)
	authed.GET("/devices/:device_id/nodes/runtime", dataSourceHandler.NodeRuntime)
	admin.GET("/devices/:device_id/context", deviceHandler.AdminInteraction)
	authed.GET("/devices/:device_id/context", deviceHandler.Interaction)
	authed.POST("/devices/:device_id/camera/live-session", cameraHandler.CreateLiveSession)
	authed.GET("/devices/:device_id/runtime/history", telemetryHandler.StatusHistory)
	authed.GET("/devices/:device_id/telemetry", telemetryHandler.QueryDevice)
	authed.GET("/devices/:device_id/metadata", computedStreamHandler.ListMetadata)
	authed.PUT("/devices/:device_id/metadata", computedStreamHandler.ReplaceMetadata)
	authed.GET("/devices/:device_id/computed-streams", computedStreamHandler.List)
	authed.POST("/devices/:device_id/computed-streams", computedStreamHandler.Create)
	authed.PATCH("/devices/:device_id/computed-streams/:data_stream_id", computedStreamHandler.Update)
	authed.DELETE("/devices/:device_id/computed-streams/:data_stream_id", computedStreamHandler.Delete)
	authed.POST("/devices/:device_id/computed-streams/preview", computedStreamHandler.Preview)
	authed.POST("/devices/:device_id/config/resync", gateDeviceWrite, dataSourceHandler.ReconcileDeviceConfig)
	authed.GET("/devices/:device_id/capture-config", dataSourceHandler.GetCaptureConfig)
	authed.PATCH("/devices/:device_id/capture-config", gateDeviceWrite, dataSourceHandler.UpdateCaptureConfig)
	authed.GET("/devices/:device_id/nodes/:node_index/sensor-config", dataSourceHandler.NodeCaptureConfig)
	authed.PATCH("/devices/:device_id/nodes/:node_index/sensor-config", gateDeviceWrite, dataSourceHandler.NodeCaptureConfig)
	authed.GET("/devices/:device_id/attributes/latest", dataSourceHandler.LatestTHCPNDeviceAttributes)
	authed.GET("/devices/:device_id/carbon/overview", dataSourceHandler.CarbonOverview)
	authed.GET("/devices/:device_id/carbon/flux", dataSourceHandler.CarbonFlux)
	authed.GET("/devices/:device_id/carbon/periods", dataSourceHandler.CarbonPeriods)
	authed.GET("/devices/:device_id/carbon/periods/:period", dataSourceHandler.CarbonPeriod)
	authed.GET("/devices/runtime", dataSourceHandler.THCPNDeviceRuntime)
	authed.GET("/devices/:device_id/sampling-profile", dataSourceHandler.GetSamplingProfile)
	authed.PATCH("/devices/:device_id/sampling-profile", gateDeviceWrite, dataSourceHandler.UpdateSamplingProfile)
	authed.GET("/devices/:device_id/media", mediaHandler.ListDevice)
	authed.GET("/devices/:device_id/media/images", mediaHandler.ListDeviceImages)
	authed.GET("/devices/:device_id/media/videos", mediaHandler.ListDeviceVideos)
	authed.GET("/devices/:device_id/public-access", liteGate(lite, publicDeviceHandler.GetManagement))
	authed.PATCH("/devices/:device_id/public-access", liteGate(lite, publicDeviceHandler.UpdateManagement))
	authed.POST("/devices/:device_id/unbind", deviceHandler.Unbind)
	authed.GET("/devices/:device_id", deviceHandler.Get)
	authed.PATCH("/devices/:device_id", deviceHandler.Update)
	authed.GET("/devices/:device_id/gateway-details", deviceProfileHandler.GatewayDetails)
	authed.GET("/devices/:device_id/observation-start", deviceProfileHandler.ObservationStarts)
	authed.GET("/devices/:device_id/installation", deviceProfileHandler.Installation)
	authed.GET("/devices/:device_id/tags", deviceProfileHandler.Tags)
	authed.PUT("/devices/:device_id/tags", deviceProfileHandler.Tags)
	authed.GET("/devices/:device_id/profile", deviceProfileHandler.Get)
	authed.GET("/devices/:device_id/environment", deviceClassificationHandler.Get)
	authed.PATCH("/devices/:device_id/environment", deviceClassificationHandler.Update)
	authed.PATCH("/devices/:device_id/profile", deviceProfileHandler.Update)
	authed.POST("/devices/:device_id/profile/images", deviceProfileHandler.Upload)
	authed.PATCH("/devices/:device_id/profile/images/:image_id", deviceProfileHandler.UpdateImage)
	authed.PUT("/devices/:device_id/profile/images/order", deviceProfileHandler.Reorder)
	authed.DELETE("/devices/:device_id/profile/images/:image_id", deviceProfileHandler.DeleteImage)
	authed.GET("/data-streams", dataStreamHandler.List)
	authed.GET("/data-streams/:data_stream_id/telemetry", telemetryHandler.QueryDataStream)
	authed.GET("/data-streams/:data_stream_id/media", mediaHandler.ListDataStream)
	authed.GET("/data-streams/:data_stream_id", dataStreamHandler.Get)
	authed.GET("/datasets", datasetHandler.List)
	authed.POST("/datasets", datasetHandler.Create)
	authed.GET("/datasets/:dataset_id", datasetHandler.Get)
	authed.GET("/datasets/:dataset_id/telemetry", datasetHandler.QueryTelemetry)
	authed.GET("/processing/plans", liteGate(lite, processingHandler.Plans))
	authed.GET("/processing/plans/:plan_id", liteGate(lite, processingHandler.Plan))
	authed.GET("/workspaces/:workspace_id/processing-tasks", liteGate(lite, processingHandler.List))
	authed.POST("/workspaces/:workspace_id/processing-tasks/preview", liteGate(lite, processingHandler.Preview))
	authed.POST("/workspaces/:workspace_id/processing-tasks", liteGate(lite, processingHandler.CreateFromPlan))
	authed.GET("/workspaces/:workspace_id/processing-tasks/:task_id", liteGate(lite, processingHandler.Get))
	authed.GET("/workspaces/:workspace_id/processing-tasks/:task_id/executions", liteGate(lite, processingHandler.Executions))
	authed.GET("/workspaces/:workspace_id/processing-tasks/:task_id/results", liteGate(lite, processingHandler.Results))
	authed.GET("/workspaces/:workspace_id/processing-tasks/:task_id/results/download", liteGate(lite, processingHandler.DownloadResults))
	authed.PATCH("/workspaces/:workspace_id/processing-tasks/:task_id/status", liteGate(lite, processingHandler.SetStatus))
	authed.GET("/workspaces/:workspace_id/processing-results/:result_id/download", liteGate(lite, processingHandler.DownloadResult))
	authed.POST("/datasets/:dataset_id/export", exportHandler.ExportDataset)
	authed.PATCH("/datasets/:dataset_id", datasetHandler.Update)
	authed.DELETE("/datasets/:dataset_id", datasetHandler.Delete)
	return nil
}

func newSMSSender(cfg config.SMSConfig, logger *slog.Logger) (smsx.Sender, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "log", "":
		return smsx.LogSender{Logger: logger}, nil
	case "noop":
		return smsx.NoopSender{}, nil
	case "aliyun":
		return smsx.NewAliyunSender(cfg)
	default:
		return nil, apperr.New(apperr.KindInvalidArgument, "unsupported sms provider")
	}
}

func newEmailSender(cfg config.EmailConfig, logger *slog.Logger) (emailx.Sender, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.Provider)) {
	case "log", "":
		return emailx.LogSender{Logger: logger}, nil
	case "noop":
		return emailx.NoopSender{}, nil
	default:
		return nil, apperr.New(apperr.KindInvalidArgument, "unsupported email provider")
	}
}

func readyHandler(deps Dependencies) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()

		if err := db.PingPostgres(ctx, deps.Postgres); err != nil {
			httpx.WriteError(c, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "postgres is not ready")
			return
		}

		if err := db.PingRedis(ctx, deps.Redis); err != nil {
			httpx.WriteError(c, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "redis is not ready")
			return
		}

		c.JSON(http.StatusOK, statusResponse{Status: "ok"})
	}
}

func adminQueues(r *redis.Client) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		status, err := task.ReadQueues(c.Request.Context(), r)
		if err != nil {
			httpx.WriteError(c, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "queue status unavailable")
			return
		}
		c.JSON(http.StatusOK, status)
	}
}
