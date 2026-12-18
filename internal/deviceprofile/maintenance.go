package deviceprofile

import (
	"context"
	"fmt"
	"image"
	"io"
	"math"
	"mime/multipart"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	_ "golang.org/x/image/webp"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/inspection"
	"thcpn-gin/internal/objectstore"
)

const (
	maintenanceAction    = "device.maintenance.create"
	maintenanceMaxPhotos = 9
	maintenanceMaxTotal  = 50 << 20
)

func (h *Handler) maintenanceAdmin(c *gin.Context) (uuid.UUID, auth.Actor, bool) {
	id, actor, ok := h.authorize(c, "device.view")
	if ok && !actor.IsSystemAdmin {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "仅管理员可访问维护记录"))
		return uuid.Nil, auth.Actor{}, false
	}
	return id, actor, ok
}

func (h *Handler) ListMaintenance(c *gin.Context) {
	id, _, ok := h.maintenanceAdmin(c)
	if !ok {
		return
	}
	page, err := strconv.ParseInt(c.DefaultQuery("page", "1"), 10, 32)
	size, sizeErr := strconv.ParseInt(c.DefaultQuery("page_size", "10"), 10, 32)
	if err != nil || sizeErr != nil || page < 1 || size < 1 || size > 50 || (page-1)*size > math.MaxInt32 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "页码从 1 开始，每页可查询 1 至 50 条维护记录"))
		return
	}
	ctx := c.Request.Context()
	q := sqlc.New(h.service.db)
	total, err := q.CountDeviceMaintenance(ctx, id)
	if err != nil {
		httpx.WriteAppError(c, mapNotFound(err, "设备不存在"))
		return
	}
	items, err := q.ListDeviceMaintenance(ctx, sqlc.ListDeviceMaintenanceParams{DeviceID: id, Limit: int32(size), Offset: int32((page - 1) * size)})
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.JSON(http.StatusOK, gin.H{"items": items, "page": page, "page_size": size, "total": total})
}

func (h *Handler) CreateMaintenance(c *gin.Context) {
	id, actor, ok := h.maintenanceAdmin(c)
	if !ok {
		return
	}
	entry := audit.FromRequest(c, audit.RecordInput{Action: maintenanceAction, ResourceType: "device", ResourceID: audit.ResourceID(id), Result: audit.ResultSuccess})
	fail := func(err error) {
		if h.record(c, actor.UserID, id, maintenanceAction, audit.ResultFailure, apperr.MessageOf(err)) {
			httpx.WriteAppError(c, err)
		}
	}
	req := c.Request
	req.Body = http.MaxBytesReader(c.Writer, req.Body, maintenanceMaxTotal+(1<<20))
	if err := req.ParseMultipartForm(2 << 20); err != nil {
		fail(apperr.New(apperr.KindInvalidArgument, "请使用维护记录表单提交，照片合计不能超过 50 MB"))
		return
	}
	defer req.MultipartForm.RemoveAll()
	files := req.MultipartForm.File["images"]
	if len(req.MultipartForm.File) > 1 || (len(files) == 0 && len(req.MultipartForm.File) > 0) || len(req.PostForm["images"]) > 0 {
		fail(apperr.New(apperr.KindInvalidArgument, "请使用 images 字段上传照片"))
		return
	}
	at, err := time.Parse(time.RFC3339, req.PostForm.Get("maintained_at"))
	if err != nil || at.IsZero() || at.After(time.Now()) {
		fail(apperr.New(apperr.KindInvalidArgument, "请填写有效的维护时间，不能晚于当前时间"))
		return
	}
	content := strings.TrimSpace(req.PostForm.Get("content"))
	if !utf8.ValidString(content) || strings.ContainsRune(content, 0) || content == "" || utf8.RuneCountInString(content) > 4000 {
		fail(apperr.New(apperr.KindInvalidArgument, "维护内容需填写 1 至 4000 个字符"))
		return
	}
	params := sqlc.CreateDeviceMaintenanceParams{
		ID: uuid.New(), DeviceID: id, MaintainedAt: pgtype.Timestamptz{Time: at, Valid: true}, Content: content,
		RecordedBy: actor.UserID, RecorderName: actor.Name, ImageKeys: []string{},
	}
	kind := req.PostForm.Get("kind")
	outcome := req.PostForm.Get("outcome")
	if kind == "" && outcome == "" && len(req.PostForm["event_ids"]) == 0 {
		kind = "other"
	} else {
		switch outcome {
		case "handled", "partial", "unresolved":
			params.Outcome = &outcome
		default:
			fail(apperr.New(apperr.KindInvalidArgument, "请填写维护结果"))
			return
		}
	}
	switch kind {
	case "routine", "repair", "parts", "calibration", "relocation", "software", "other":
		params.Kind = kind
	default:
		fail(apperr.New(apperr.KindInvalidArgument, "请选择维护类型"))
		return
	}
	engineer := actor.SystemAdministratorID()
	if raw := req.PostForm.Get("engineer_id"); raw != "" {
		engineer, err = uuid.Parse(raw)
		if err != nil {
			fail(apperr.New(apperr.KindInvalidArgument, "维护人员无效"))
			return
		}
	}
	params.EngineerID = &engineer
	params.EventIds = []uuid.UUID{}
	for _, raw := range req.PostForm["event_ids"] {
		event, parseErr := uuid.Parse(raw)
		if parseErr != nil || len(params.EventIds) >= 1000 {
			fail(apperr.New(apperr.KindInvalidArgument, "关联异常无效或超过 1000 条"))
			return
		}
		params.EventIds = append(params.EventIds, event)
	}
	record, err := h.service.createMaintenance(req.Context(), params, files, entry)
	if err != nil {
		fail(err)
		return
	}
	c.JSON(http.StatusCreated, record)
}

func (s *Service) createMaintenance(ctx context.Context, params sqlc.CreateDeviceMaintenanceParams, files []*multipart.FileHeader, entry audit.RecordInput) (sqlc.CreateDeviceMaintenanceRow, error) {
	var zero sqlc.CreateDeviceMaintenanceRow
	if len(files) > maintenanceMaxPhotos {
		return zero, apperr.New(apperr.KindInvalidArgument, "每条记录最多上传 9 张现场照片")
	}
	if len(files) > 0 {
		if _, err := sqlc.New(s.db).GetDevice(ctx, params.DeviceID); err != nil {
			return zero, mapNotFound(err, "设备不存在")
		}
	}
	// Stage images before taking the device lock. Only publish their keys with the record.
	committed := false
	defer func() {
		if committed || len(params.ImageKeys) == 0 {
			return
		}
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		for _, key := range params.ImageKeys {
			_ = s.store.Delete(cleanup, key)
		}
	}()
	var total int64
	for _, file := range files {
		total += file.Size
		if total > maintenanceMaxTotal {
			return zero, apperr.New(apperr.KindInvalidArgument, "现场照片合计不能超过 50 MB")
		}
		key, err := s.uploadMaintenanceImage(ctx, params.ID, file)
		if err != nil {
			return zero, err
		}
		params.ImageKeys = append(params.ImageKeys, key)
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return zero, err
	}
	defer tx.Rollback(ctx)
	q := sqlc.New(tx)
	if _, err = q.LockDeviceProfileUploads(ctx, params.DeviceID); err != nil {
		return zero, mapNotFound(err, "设备不存在")
	}
	// The deletion workflow holds the same device lock while checking blockers.
	pending, err := q.DeviceMaintenanceDeletionPending(ctx, params.DeviceID.String())
	if err != nil {
		return zero, err
	}
	if pending {
		return zero, apperr.New(apperr.KindConflict, "设备正在删除或等待清理，不能新增维护记录")
	}
	if err = tx.QueryRow(ctx, "SELECT name FROM system_admins WHERE id=$1 AND status='active' FOR SHARE", params.EngineerID).Scan(&params.EngineerName); err != nil {
		return zero, mapNotFound(err, "维护人员不存在或已停用")
	}
	record, err := q.CreateDeviceMaintenance(ctx, params)
	if err != nil {
		return zero, err
	}
	if params.Outcome != nil {
		if err = inspection.LinkMaintenance(ctx, tx, params.DeviceID, params.ID, params.RecordedBy, *params.EngineerID, params.EventIds, *params.Outcome, params.MaintainedAt.Time); err != nil {
			return zero, err
		}
	}
	if _, err = audit.RecordTx(ctx, tx, entry); err != nil {
		return zero, err
	}
	if err = tx.Commit(ctx); err != nil {
		return zero, err
	}
	committed = true
	return record, nil
}

func (s *Service) uploadMaintenanceImage(ctx context.Context, record uuid.UUID, header *multipart.FileHeader) (string, error) {
	if header.Size <= 0 || header.Size > MaxImageSize {
		return "", apperr.New(apperr.KindInvalidArgument, "现场照片不能为空，单张不能超过 10 MB")
	}
	file, err := header.Open()
	if err != nil {
		return "", err
	}
	defer file.Close()
	cfg, format, err := image.DecodeConfig(file)
	mimeType := "image/" + format
	if err != nil || !allowedContentType(mimeType) || cfg.Width <= 0 || cfg.Height <= 0 {
		return "", apperr.New(apperr.KindInvalidArgument, "请上传有效的 JPEG、PNG 或 WebP 照片")
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	key := fmt.Sprintf("device-maintenance/%s/%s%s", record, uuid.New(), extensionFor(mimeType))
	if err = s.store.Put(ctx, objectstore.PutInput{ObjectKey: key, ContentType: mimeType, Body: file}); err != nil {
		return "", err
	}
	return key, nil
}

func (h *Handler) MaintenanceImage(c *gin.Context) {
	id, _, ok := h.maintenanceAdmin(c)
	if !ok {
		return
	}
	record, err := uuid.Parse(c.Param("record_id"))
	number, numberErr := strconv.Atoi(c.Param("image_number"))
	if err != nil || numberErr != nil || number < 1 || number > maintenanceMaxPhotos {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "维护记录或照片序号无效"))
		return
	}
	ctx := c.Request.Context()
	key, err := sqlc.New(h.service.db).GetDeviceMaintenanceImage(ctx, sqlc.GetDeviceMaintenanceImageParams{DeviceID: id, RecordID: record, ImageNumber: int32(number)})
	if err != nil {
		httpx.WriteAppError(c, mapNotFound(err, "找不到该设备的维护照片"))
		return
	}
	photo, err := h.service.store.Get(ctx, key)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	defer photo.Body.Close()
	mimeType := map[string]string{".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}[path.Ext(key)]
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.DataFromReader(http.StatusOK, -1, mimeType, photo.Body, nil)
}
