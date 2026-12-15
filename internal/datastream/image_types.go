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
	rows, err := s.db.Query(ctx, `SELECT v.id,v.image_type,v.image_type_source,v.legacy_ndvi,i.paired_nir_id,coalesce(i.review_required,false) FROM device_image_sources v LEFT JOIN image_stream_settings i ON i.stream_id=v.id WHERE v.id=ANY($1::uuid[])`, ids)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "read image types", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var typ, source string
		var legacy bool
		var pair *uuid.UUID
		var review bool
		if err := rows.Scan(&id, &typ, &source, &legacy, &pair, &review); err != nil {
			return err
		}
		item := &items[index[id]]
		item.PairedNIR, item.ReviewRequired = pair, review
		item.ImageType, item.ImageTypeSource, item.LegacyNDVI = typ, source, legacy
	}
	return rows.Err()
}

type ImageTypeUpdate struct {
	PreviousName *string `json:"previous_name,omitempty"`
	Pair         *string `json:"paired_nir_id,omitempty"`
	PreviousPair string  `json:"previous_paired_nir_id,omitempty"`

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
		if _, err := tx.Exec(ctx, "SELECT id FROM devices WHERE id=$1 FOR UPDATE", deviceID); err != nil {
			return err
		}
		for i, c := range changes {
			if c.StreamID == uuid.Nil || c.Code == "" || !imagery.Valid(c.Type) || (i > 0 && c.StreamID == changes[i-1].StreamID) {
				return apperr.New(apperr.KindInvalidArgument, "图片数据流重复或影像类型无效")
			}
			var id uuid.UUID
			var name string
			err := tx.QueryRow(ctx, `SELECT id,name FROM data_streams WHERE id=$1 AND device_id=$2 AND code=$3 AND type='image' AND status='active' FOR UPDATE`, c.StreamID, deviceID, c.Code).Scan(&id, &name)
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
			if (c.PreviousName != nil && name != *c.PreviousName) || typ != c.PreviousType || source != c.PreviousSource {
				return apperr.New(apperr.KindConflict, "影像类型已变更，请刷新后重试")
			}
			if c.Pair != nil {
				var old string
				if err := tx.QueryRow(ctx, `SELECT coalesce((SELECT paired_nir_id::text FROM image_stream_settings WHERE stream_id=$1),'')`, id).Scan(&old); err != nil {
					return err
				}
				if old != c.PreviousPair {
					return apperr.New(apperr.KindConflict, "配对已变化，请刷新")
				}
			}
			if typ != c.Type || c.Pair != nil {
				if _, err := tx.Exec(ctx, `UPDATE image_stream_settings SET paired_nir_id=NULL WHERE stream_id=$1 OR ($2 AND paired_nir_id=$1)`, id, typ != c.Type); err != nil {
					return err
				}
			}
			// Once a camera has been reviewed it must not silently regain the NDVI exception.
			_, err = tx.Exec(ctx, `INSERT INTO image_stream_settings(stream_id,image_type) VALUES($1,$2)
    ON CONFLICT(stream_id) DO UPDATE SET image_type=EXCLUDED.image_type,legacy_ndvi=false,review_required=false,frozen_default=false`, id, c.Type)
			if err != nil {
				return err
			}
		}
		for _, c := range changes {
			if c.Pair == nil || *c.Pair == "" {
				continue
			}
			nir, err := uuid.Parse(*c.Pair)
			if err != nil || c.Type != "red" {
				return apperr.New(apperr.KindInvalidArgument, "仅红光通道可指定配对")
			}
			result, err := tx.Exec(ctx, `UPDATE image_stream_settings SET paired_nir_id=$2 WHERE stream_id=$1 AND EXISTS (
            SELECT 1 FROM data_streams ds JOIN image_stream_settings n ON n.stream_id=ds.id
            WHERE ds.id=$2 AND ds.device_id=$3 AND ds.status='active' AND ds.type='image' AND n.image_type='nir'
            AND NOT n.review_required FOR UPDATE OF ds,n)
            AND NOT EXISTS (SELECT 1 FROM image_stream_settings WHERE paired_nir_id=$2)`, c.StreamID, nir, deviceID)
			if err != nil {
				return err
			}
			if result.RowsAffected() != 1 {
				return apperr.New(apperr.KindConflict, "请选择同设备已确认且未配对的近红外通道")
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
