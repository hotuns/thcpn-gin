package datastream

import (
	"context"
	"net/http"
	"sort"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/adminauth"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/imagery"
)

func (s *Service) imageTypes(ctx context.Context, items []DataStream) error {
	index := map[uuid.UUID]int{}
	ids := []uuid.UUID{}
	for i, item := range items {
		if item.Type == "image" {
			index[item.ID] = i
			ids = append(ids, item.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := s.db.Query(ctx, `SELECT id,image_type,image_type_source,legacy_ndvi FROM device_image_sources WHERE id=ANY($1::uuid[])`, ids)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "read image types", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var typ, source string
		var legacy bool
		if err := rows.Scan(&id, &typ, &source, &legacy); err != nil {
			return err
		}
		item := &items[index[id]]
		item.ImageType, item.ImageTypeSource, item.LegacyNDVI = typ, source, legacy
	}
	return rows.Err()
}

type ImageTypeUpdate struct {
	StreamID       uuid.UUID `json:"stream_id"`
	Code           string    `json:"code"`
	Type           string    `json:"image_type"`
	PreviousType   string    `json:"previous_type"`
	PreviousSource string    `json:"previous_source"`
}

func (s *Service) SetImageTypes(ctx context.Context, deviceID uuid.UUID, changes []ImageTypeUpdate) error {
	if len(changes) == 0 || len(changes) > 256 {
		return apperr.New(apperr.KindInvalidArgument, "请选择 1 至 256 个图片数据流")
	}
	sort.Slice(changes, func(i, j int) bool { return changes[i].StreamID.String() < changes[j].StreamID.String() })
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		for i, c := range changes {
			if c.StreamID == uuid.Nil || c.Code == "" || (c.Type != "inherit" && !imagery.Valid(c.Type)) || (i > 0 && c.StreamID == changes[i-1].StreamID) {
				return apperr.New(apperr.KindInvalidArgument, "图片数据流重复或影像类型无效")
			}
			var id uuid.UUID
			err := tx.QueryRow(ctx, `SELECT id FROM data_streams WHERE id=$1 AND device_id=$2 AND code=$3 AND type='image' AND status='active' FOR UPDATE`, c.StreamID, deviceID, c.Code).Scan(&id)
			if err == pgx.ErrNoRows {
				return apperr.New(apperr.KindConflict, "图片来源已变更，请刷新后重试")
			}
			if err != nil {
				return err
			}
			var typ, source string
			if err = tx.QueryRow(ctx, `SELECT image_type,image_type_source FROM device_image_sources WHERE id=$1`, id).Scan(&typ, &source); err != nil {
				return err
			}
			if typ != c.PreviousType || source != c.PreviousSource {
				return apperr.New(apperr.KindConflict, "影像类型已变更，请刷新后重试")
			}
			// Once a camera has been reviewed it must not silently regain the NDVI exception.
			_, err = tx.Exec(ctx, `INSERT INTO image_stream_settings(stream_id,image_type) VALUES($1,NULLIF($2,'inherit'))
    ON CONFLICT(stream_id) DO UPDATE SET image_type=EXCLUDED.image_type,legacy_ndvi=false`, id, c.Type)
			if err != nil {
				return err
			}
		}
		return nil
	})
}

func (h *Handler) AdminSetImageTypes(c *gin.Context) {
	actor, ok := adminauth.ActorFromContext(c)
	if !ok {
		return
	}
	id, ok := parseUUIDValue(c.Param("device_id"), "device_id", c)
	if !ok {
		return
	}
	var req struct {
		Items []ImageTypeUpdate `json:"items"`
	}
	var err error
	if c.ShouldBindJSON(&req) != nil {
		err = apperr.New(apperr.KindInvalidArgument, "影像类型参数错误")
	} else {
		err = h.service.SetImageTypes(c.Request.Context(), id, req.Items)
	}
	entry := audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: audit.UserActorID(actor.UserID), Action: "device.image_types.update", ResourceType: "device", ResourceID: &id, Result: audit.ResultSuccess}
	if err != nil {
		entry.Result = audit.ResultFailure
		entry.Reason = apperr.MessageOf(err)
	}
	if !h.record(c, entry) {
		return
	}
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
