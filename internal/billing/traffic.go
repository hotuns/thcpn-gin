package billing

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/httpx"
)

var beijing = time.FixedZone("CST", 8*3600)

// A free download contributes to operational statistics but uses neither allowance.
func recordFreeDownload(ctx context.Context, db sqlc.DBTX, in ReserveDownloadInput) error {
	_, err := db.Exec(ctx, `INSERT INTO workspace_download_usage
 (workspace_id,usage_month,source_type,resource_id,object_key,bytes,actor_user_id,idempotency_key)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(workspace_id,idempotency_key) DO NOTHING`,
		in.WorkspaceID, monthStart(time.Now().UTC()), in.SourceType, in.ResourceID, in.ObjectKey, in.Bytes, in.ActorUserID, in.IdempotencyKey)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "record free download", err)
	}
	return nil
}

type ImageUsage struct {
	Kind           string `json:"kind"`
	Loads          int64  `json:"loads"`
	Measured       int64  `json:"measured_bytes"`
	Estimated      int64  `json:"estimated_bytes"`
	EstimatedLoads int64  `json:"estimated_loads"`
}

func (s *Service) addImageUsage(ctx context.Context, id uuid.UUID, in ImageUsage) error {
	if (in.Kind != "thumbnail" && in.Kind != "preview") || in.Loads < 1 || in.Loads > 500 || in.EstimatedLoads < 0 || in.EstimatedLoads > in.Loads ||
		in.Measured < 0 || in.Estimated < 0 || in.Measured > (in.Loads-in.EstimatedLoads)*(64<<20) || in.Estimated > in.EstimatedLoads*(64<<20) ||
		in.Measured < in.Loads-in.EstimatedLoads || in.Estimated < in.EstimatedLoads {
		return apperr.New(apperr.KindInvalidArgument, "图片统计参数无效")
	}
	_, err := s.db.Exec(ctx, `INSERT INTO workspace_image_usage_daily AS u
 (usage_day,workspace_id,kind,loads,measured_bytes,estimated_bytes,estimated_loads)
 VALUES ((now() AT TIME ZONE 'Asia/Shanghai')::date,$1,$2,$3,$4,$5,$6)
 ON CONFLICT (usage_day,workspace_id,kind) DO UPDATE SET loads=u.loads+excluded.loads,
 measured_bytes=u.measured_bytes+excluded.measured_bytes,estimated_bytes=u.estimated_bytes+excluded.estimated_bytes,
 estimated_loads=u.estimated_loads+excluded.estimated_loads`, id, in.Kind, in.Loads, in.Measured, in.Estimated, in.EstimatedLoads)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "record image usage", err)
	}
	return nil
}

func (h *Handler) ReportImageUsage(c *gin.Context) {
	id, ok := parseWorkspaceID(c)
	if !ok || !h.userCanView(c, id) {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	var in ImageUsage
	if c.ShouldBindJSON(&in) != nil {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "图片统计参数无效"))
		return
	}
	if err := h.service.addImageUsage(c.Request.Context(), id, in); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

type TrafficRow struct {
	WorkspaceID    uuid.UUID `json:"workspace_id"`
	Name           string    `json:"workspace_name"`
	Demo           bool      `json:"demo"`
	Day            string    `json:"day"`
	Kind           string    `json:"kind"`
	Count          int64     `json:"count"`
	Bytes          int64     `json:"bytes"`
	Estimated      int64     `json:"estimated_bytes"`
	EstimatedCount int64     `json:"estimated_count"`
}

func (s *Service) traffic(ctx context.Context, start, end time.Time) ([]TrafficRow, error) {
	rows, err := s.db.Query(ctx, `WITH usage AS (
 SELECT workspace_id,(created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,source_type AS kind,
 count(*) AS n,sum(bytes)::bigint AS total,0::bigint AS estimated,0::bigint AS estimated_n
 FROM workspace_download_usage WHERE created_at>=$1 AND created_at<$2 GROUP BY 1,2,3
 UNION ALL
 SELECT workspace_id,usage_day,kind,loads,measured_bytes+estimated_bytes,estimated_bytes,estimated_loads
 FROM workspace_image_usage_daily WHERE usage_day>=($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
 AND usage_day<($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
 )
 SELECT w.id,w.name,w.is_demo_workspace,coalesce(to_char(u.day,'YYYY-MM-DD'),''),coalesce(u.kind,''),
 coalesce(u.n,0),coalesce(u.total,0),coalesce(u.estimated,0),coalesce(u.estimated_n,0)
 FROM workspaces w LEFT JOIN usage u ON w.id=u.workspace_id ORDER BY w.name,u.day,u.kind`, start, end)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "load workspace traffic", err)
	}
	defer rows.Close()
	result := []TrafficRow{}
	for rows.Next() {
		var r TrafficRow
		if err := rows.Scan(&r.WorkspaceID, &r.Name, &r.Demo, &r.Day, &r.Kind, &r.Count, &r.Bytes, &r.Estimated, &r.EstimatedCount); err != nil {
			return nil, err
		}
		result = append(result, r)
	}
	return result, rows.Err()
}

func (h *Handler) AdminTraffic(c *gin.Context) {
	if _, ok := adminActor(c); !ok {
		return
	}
	start, e1 := time.ParseInLocation(time.DateOnly, c.Query("start"), beijing)
	end, e2 := time.ParseInLocation(time.DateOnly, c.Query("end"), beijing)
	if e1 != nil || e2 != nil || end.Before(start) || end.Sub(start) >= 366*24*time.Hour {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "请选择 1 至 366 天的日期范围"))
		return
	}
	result, err := h.service.traffic(c.Request.Context(), start, end.AddDate(0, 0, 1))
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": result})
}
