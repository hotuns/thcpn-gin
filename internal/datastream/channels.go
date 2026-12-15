package datastream

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/httpx"
)

type channelFilter struct {
	device, search, organization, series, model, kind string
	page, size                                        int
}

type channelRow struct {
	ID           uuid.UUID  `json:"id"`
	DeviceID     uuid.UUID  `json:"device_id"`
	DeviceName   string     `json:"device_name"`
	Asset        string     `json:"asset_no"`
	Organization string     `json:"organization"`
	Model        string     `json:"model"`
	Name         string     `json:"name"`
	Code         string     `json:"code"`
	ImageType    string     `json:"image_type"`
	Source       string     `json:"image_type_source"`
	Legacy       bool       `json:"legacy_ndvi"`
	Review       bool       `json:"review_required"`
	Pair         *uuid.UUID `json:"paired_nir_id,omitempty"`
	TaskCount    int        `json:"task_count"`
}

func (s *Service) channels(ctx context.Context, f channelFilter) ([]channelRow, int, error) {
	rows, err := s.db.Query(ctx, `
 WITH channels AS (
 SELECT ds.id,d.id device_id,d.name device_name,coalesce(d.asset_no,'') asset,
 coalesce(w.name,'') organization,coalesce(pm.name_zh,'') model,ds.name,ds.code,v.image_type,v.image_type_source,
 v.legacy_ndvi,coalesce(i.review_required,false) review,i.paired_nir_id,count(*) over() total
 FROM device_image_sources v JOIN data_streams ds ON ds.id=v.id JOIN devices d ON d.id=ds.device_id
 LEFT JOIN image_stream_settings i ON i.stream_id=ds.id
 LEFT JOIN device_assignments a ON a.device_id=d.id AND a.status='active'
 LEFT JOIN workspaces w ON w.id=a.workspace_id
 LEFT JOIN product_models pm ON pm.id=d.product_model_id
 WHERE v.status='active' AND ($1='' OR d.id::text=$1)
 AND ($2='' OR position(lower($2) in lower(concat_ws(' ',d.name,d.asset_no,ds.name,ds.code)))>0)
 AND ($3='' OR position(lower($3) in lower(w.name))>0)
 AND ($4='' OR pm.series_id::text=$4) AND ($5='' OR pm.id::text=$5)
 AND ($6='' OR v.image_type=$6 OR ($6='review' AND i.review_required))
 ORDER BY d.asset_no,d.id,ds.name,ds.id LIMIT $7 OFFSET $8
 )
 SELECT c.*, (SELECT count(distinct t.id) FROM processing_task_inputs p JOIN processing_tasks t ON t.id=p.task_id AND t.current_version=p.task_version
 WHERE p.source_id=c.id AND t.status='active') FROM channels c ORDER BY c.asset,c.device_id,c.name,c.id`,
		f.device, f.search, f.organization, f.series, f.model, f.kind, f.size, (f.page-1)*f.size)
	if err != nil {
		return nil, 0, err
	}
	total := 0
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (channelRow, error) {
		var r channelRow
		err := row.Scan(&r.ID, &r.DeviceID, &r.DeviceName, &r.Asset, &r.Organization, &r.Model, &r.Name, &r.Code, &r.ImageType, &r.Source, &r.Legacy, &r.Review, &r.Pair, &total, &r.TaskCount)
		return r, err
	})
	return items, total, err
}

func (h *Handler) AdminChannels(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if page < 1 || page > 1000000 || size < 1 || size > 100 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "分页范围无效"))
		return
	}
	items, total, err := h.service.channels(c.Request.Context(), channelFilter{
		device: c.Query("device_id"), search: strings.TrimSpace(c.Query("search")), organization: strings.TrimSpace(c.Query("organization")),
		series: c.Query("series_id"), model: c.Query("model_id"), kind: c.Query("image_type"), page: page, size: size})
	if err != nil {
		httpx.WriteAppError(c, apperr.Wrap(apperr.KindInternal, "list image channels", err))
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total})
}
