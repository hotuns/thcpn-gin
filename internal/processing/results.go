package processing

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/billing"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/export"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/permission"
	"thcpn-gin/internal/telemetry"
)

func (h *Handler) SetQueryLimits(limits config.QueryLimitsConfig) { h.limits = limits }

func (h *Handler) Results(c *gin.Context)         { h.readResults(c, false) }
func (h *Handler) DownloadResults(c *gin.Context) { h.readResults(c, true) }

func (h *Handler) readResults(c *gin.Context, download bool) {
	workspace, actor, ok := h.authorize(c, "processing.view")
	if !ok {
		return
	}
	id, ok := parseID(c.Param("task_id"), "task_id", c)
	if !ok {
		return
	}
	start, e1 := time.Parse(time.RFC3339, c.Query("start_time"))
	end, e2 := time.Parse(time.RFC3339, c.Query("end_time"))
	if e1 != nil || e2 != nil || !end.After(start) {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "请选择有效时间范围，结束时间必须晚于开始时间"))
		return
	}
	ctx := c.Request.Context()
	task, err := h.service.GetTask(ctx, workspace, id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	action := "telemetry.view_history"
	if download {
		action = export.ActionTelemetryExport
	}
	decision, err := h.checker.Can(ctx, permission.Actor{UserID: actor.UserID}, action, permission.ResourceRef{Type: task.TargetType, ID: task.TargetID})
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if !decision.Allowed {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "没有该处理目标的数据查询或导出权限"))
		return
	}
	var rights map[string]int
	if h.billing != nil {
		rights, err = h.billing.Effective(ctx, workspace)
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
	}
	limit := 0
	if download {
		err = export.ValidateDataRange(ctx, start, end, rights)
	} else {
		limit, err = telemetry.ResultLimits(ctx, h.limits, start, end, rights)
	}
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	items, err := h.service.resultsInRange(ctx, workspace, id, start, end, limit)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if !download {
		c.JSON(http.StatusOK, gin.H{"items": items})
		return
	}
	data, err := resultWorkbook(task.Outputs, items)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if h.billing != nil {
		err = h.billing.ReserveDownload(ctx, billing.ReserveDownloadInput{WorkspaceID: workspace, SourceType: "processing", ResourceID: &id, ObjectKey: "processing/" + id.String() + "/results.xlsx", Bytes: int64(len(data)), ActorUserID: &actor.UserID, IdempotencyKey: "processing:" + uuid.NewString()})
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
	}
	c.Header("Content-Disposition", "attachment; filename=results.xlsx")
	c.Header("Cache-Control", "private, no-store")
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data)
}

// Filter before limiting. The execution log is capped at 100 and is not a time series.
func (s *Service) resultsInRange(ctx context.Context, workspace, id uuid.UUID, start, end time.Time, limit int) ([]Execution, error) {
	rows, err := s.db.Query(ctx, `
 SELECT e.id,e.task_version,e.input_key,e.attempt,e.observed_at,e.created_at,
 CASE WHEN $5 AND jsonb_typeof(e.request_json)='array' THEN e.request_json ELSE '[]'::jsonb END,
 r.id,r.output_code,r.kind,COALESCE(r.observed_at,e.observed_at,e.created_at),
 r.numeric_value,r.unit,r.record_json,r.object_key IS NOT NULL,r.content_type,r.created_at
 FROM processing_tasks t JOIN processing_executions e ON e.task_id=t.id
 JOIN processing_results r ON r.execution_id=e.id
 WHERE t.workspace_id=$1 AND t.id=$2 AND e.status='success'
 AND COALESCE(r.observed_at,e.observed_at,e.created_at) BETWEEN $3 AND $4
 AND ($5 OR r.kind IN ('metric','record'))
 ORDER BY e.created_at,e.id,r.output_code`, workspace, id, start, end, limit > 0)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "query processing results", err)
	}
	defer rows.Close()
	items := []Execution{}
	counts := map[string]int{}
	exportLimit := export.PointLimit(ctx)
	for rows.Next() {
		e := Execution{TaskID: id, Status: "success"}
		var r Result
		var artifact bool
		if err := rows.Scan(&e.ID, &e.TaskVersion, &e.InputKey, &e.Attempt, &e.ObservedAt, &e.CreatedAt, &e.Inputs, &r.ID, &r.OutputCode, &r.Kind, &r.ObservedAt, &r.NumericValue, &r.Unit, &r.Record, &artifact, &r.ContentType, &r.CreatedAt); err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "scan processing result", err)
		}
		counts[r.OutputCode]++
		if limit == 0 && counts[r.OutputCode] > exportLimit {
			return nil, apperr.New(apperr.KindInvalidArgument, fmt.Sprintf("每个指标单次最多导出 %d 条数据，请缩短时间范围后分批导出", exportLimit))
		}
		if limit > 0 && counts[r.OutputCode] > limit {
			return nil, apperr.LimitExceeded("query_points", int64(limit), int64(counts[r.OutputCode]), "points")
		}
		if artifact {
			r.URL = "/api/v1/workspaces/" + workspace.String() + "/processing-results/" + r.ID.String() + "/download"
		}
		if len(items) == 0 || items[len(items)-1].ID != e.ID {
			items = append(items, e)
		}
		last := &items[len(items)-1]
		last.Results = append(last.Results, r)
	}
	return items, rows.Err()
}

func resultWorkbook(outputs []TaskOutput, items []Execution) ([]byte, error) {
	names := map[string]string{}
	for _, o := range outputs {
		names[o.Code] = o.Name
	}
	columns := []string{}
	seen := map[string]bool{}
	var rows []export.MeasurementRow
	for _, item := range items {
		byTime := map[time.Time]int{}
		for _, r := range item.Results {
			var value any
			switch {
			case r.Kind == "metric" && r.NumericValue != nil:
				value = *r.NumericValue
			case r.Kind == "record":
				value = string(r.Record)
			default:
				continue
			}
			col := r.OutputCode
			if name := names[col]; name != "" && name != col {
				col = name + " [" + col + "]"
			}
			if r.Unit != nil && *r.Unit != "" {
				col += " (" + *r.Unit + ")"
			}
			if !seen[col] {
				columns = append(columns, col)
				seen[col] = true
			}
			at := r.ObservedAt.UTC()
			idx, ok := byTime[at]
			if !ok {
				idx = len(rows)
				byTime[at] = idx
				rows = append(rows, export.MeasurementRow{Time: at, Values: map[string]any{}})
			}
			rows[idx].Values[col] = value
		}
	}
	if len(rows) == 0 {
		return nil, apperr.New(apperr.KindNotFound, "所选时间范围内没有可下载的成果数据")
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Time.Before(rows[j].Time) })
	return export.MeasurementWorkbook(columns, rows)
}
