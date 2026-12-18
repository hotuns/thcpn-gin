package inspection

import (
	"context"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"

	"thcpn-gin/internal/httpx"
)

const templateFields = `id,family,device_type,metric_code,unit,kind,lower_value,upper_value,invalid_value,consecutive,enabled,updated_at`

func (s *Service) Templates(ctx context.Context) ([]Template, error) {
	rows, err := s.DB.Query(ctx, "SELECT "+templateFields+" FROM device_inspection_templates ORDER BY family,metric_code,unit,kind")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Template{}
	for rows.Next() {
		var t Template
		if err := rows.Scan(&t.ID, &t.Family, &t.DeviceType, &t.Code, &t.Unit, &t.Kind, &t.Lower, &t.Upper, &t.Invalid, &t.Consecutive, &t.Enabled, &t.Updated); err != nil {
			return nil, err
		}
		result = append(result, t)
	}
	return result, rows.Err()
}

func validTemplate(t Template) bool {
	if (t.Family != "thcpn" && t.Family != "carbon") || t.Code == "" || len(t.Code) > 120 || len(t.Unit) > 32 || t.Consecutive < 2 || t.Consecutive > 100 {
		return false
	}
	for _, v := range []*float64{t.Lower, t.Upper, t.Invalid} {
		if v != nil && (math.IsNaN(*v) || math.IsInf(*v, 0)) {
			return false
		}
	}
	switch t.DeviceType {
	case "all", "standalone", "gateway", "gateway_node":
	default:
		return false
	}
	switch t.Kind {
	case "range":
		return t.Invalid == nil && (t.Lower != nil || t.Upper != nil) && (t.Lower == nil || t.Upper == nil || *t.Lower < *t.Upper)
	case "invalid":
		return t.Invalid != nil && t.Lower == nil && t.Upper == nil
	case "zero":
		return t.Lower == nil && t.Upper == nil && t.Invalid == nil
	}
	return false
}

func (s *Service) ListTemplates(c *gin.Context) {
	items, err := s.Templates(c.Request.Context())
	if writeError(c, err) {
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (s *Service) SaveTemplate(c *gin.Context) {
	var t Template
	if c.ShouldBindJSON(&t) != nil {
		invalid(c, "巡检模板格式无效")
		return
	}
	if t.DeviceType == "" {
		t.DeviceType = "all"
	}
	if t.Family == "carbon" {
		t.DeviceType = "all"
	}
	t.Code, t.Unit = strings.ToLower(strings.TrimSpace(t.Code)), strings.TrimSpace(t.Unit)
	if !validTemplate(t) {
		invalid(c, "请检查指标编码、单位、上下限或连续采样次数（2–100）")
		return
	}
	ctx := c.Request.Context()
	tx, err := s.DB.Begin(ctx)
	if writeError(c, err) {
		return
	}
	defer tx.Rollback(ctx)
	if t.ID == uuid.Nil {
		err = tx.QueryRow(ctx, `INSERT INTO device_inspection_templates(family,device_type,metric_code,unit,kind,lower_value,upper_value,invalid_value,consecutive,enabled)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(family,device_type,metric_code,unit,kind) DO NOTHING RETURNING id,updated_at`,
			t.Family, t.DeviceType, t.Code, t.Unit, t.Kind, t.Lower, t.Upper, t.Invalid, t.Consecutive, t.Enabled).Scan(&t.ID, &t.Updated)
		if errors.Is(err, pgx.ErrNoRows) {
			invalid(c, "此数据源和指标已存在同类模板，请编辑现有模板")
			return
		}
	} else {
		err = tx.QueryRow(ctx, `UPDATE device_inspection_templates SET lower_value=$7,upper_value=$8,invalid_value=$9,consecutive=$10,enabled=$11,updated_at=now()
 WHERE id=$1 AND family=$2 AND device_type=$3 AND metric_code=$4 AND unit=$5 AND kind=$6 RETURNING updated_at`,
			t.ID, t.Family, t.DeviceType, t.Code, t.Unit, t.Kind, t.Lower, t.Upper, t.Invalid, t.Consecutive, t.Enabled).Scan(&t.Updated)
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteAppError(c, apperr.New(apperr.KindNotFound, "未找到模板，不能修改指标标识"))
			return
		}
	}
	if writeError(c, err) {
		return
	}
	if writeError(c, tx.Commit(ctx)) {
		return
	}
	c.JSON(http.StatusOK, t)
}

type DeviceCheck struct {
	DeviceID      uuid.UUID  `json:"device_id"`
	Name          string     `json:"name"`
	AssetNo       string     `json:"asset_no"`
	Family        string     `json:"family"`
	CheckedAt     *time.Time `json:"checked_at"`
	Latest        *time.Time `json:"latest_sample_at"`
	ScheduleKnown bool       `json:"schedule_known"`
	Overdue       bool       `json:"overdue"`
	Error         string     `json:"error"`
}

func (s *Service) Devices(c *gin.Context) {
	state := c.DefaultQuery("state", "attention")
	switch state {
	case "all", "attention", "error", "unknown", "pending", "overdue":
	default:
		invalid(c, "巡检状态无效")
		return
	}
	ctx := c.Request.Context()
	rows, err := s.DB.Query(ctx, eligible+`
 SELECT e.id,e.name,e.asset_no,e.family,st.checked_at,st.latest_sample_at,COALESCE(st.schedule_known,false),COALESCE(st.error,''),COALESCE(st.next_check_at < now()-interval '5 minutes',false),count(*) OVER()
 FROM eligible e LEFT JOIN device_inspection_state st ON st.device_id=e.id
 WHERE ($1='all' OR ($1='attention' AND (st.checked_at IS NULL OR st.error<>'' OR st.next_check_at < now()-interval '5 minutes')) OR
 ($1='overdue' AND st.next_check_at < now()-interval '5 minutes') OR ($1='error' AND st.error<>'') OR ($1='pending' AND st.checked_at IS NULL) OR ($1='unknown' AND st.checked_at IS NOT NULL AND NOT st.schedule_known))
 AND ($2='' OR e.name ILIKE '%'||$2||'%' OR e.asset_no ILIKE '%'||$2||'%')
 ORDER BY st.checked_at DESC NULLS FIRST,e.name,e.id LIMIT 50 OFFSET $3`, state, search(c), offset(c))
	if writeError(c, err) {
		return
	}
	defer rows.Close()
	items := []DeviceCheck{}
	var total int
	for rows.Next() {
		var d DeviceCheck
		if writeError(c, rows.Scan(&d.DeviceID, &d.Name, &d.AssetNo, &d.Family, &d.CheckedAt, &d.Latest, &d.ScheduleKnown, &d.Error, &d.Overdue, &total)) {
			return
		}
		items = append(items, d)
	}
	if writeError(c, rows.Err()) {
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total})
}

func (s *Service) Overview(c *gin.Context) {
	ctx := c.Request.Context()
	day := c.DefaultQuery("date", time.Now().In(beijing).Format(time.DateOnly))
	start, err := time.ParseInLocation(time.DateOnly, day, beijing)
	if err != nil {
		invalid(c, "汇总日期格式应为 YYYY-MM-DD")
		return
	}
	stats := make(map[string]int)
	var covered, checked, unknown, failed, overdue, created, recovered, open int
	var warning, critical, working int
	err = s.DB.QueryRow(ctx, eligible+`
 SELECT count(*),count(st.checked_at),count(*) FILTER(WHERE st.checked_at IS NOT NULL AND NOT st.schedule_known),
 count(*) FILTER(WHERE st.error<>''),count(*) FILTER(WHERE st.next_check_at < now()-interval '5 minutes')
 FROM eligible e LEFT JOIN device_inspection_state st ON st.device_id=e.id`).Scan(&covered, &checked, &unknown, &failed, &overdue)
	if writeError(c, err) {
		return
	}
	err = s.DB.QueryRow(ctx, work+`, grouped AS (SELECT device_id,bool_or(severity='critical') red,bool_or(phase='pending') pending,bool_or(phase='working') working FROM work WHERE phase NOT IN ('inactive','resolved') GROUP BY device_id)
 SELECT (SELECT count(*) FROM device_inspection_events WHERE detected_at >= $1 AND detected_at < $2),
 (SELECT count(*) FROM device_inspection_events WHERE resolved_at >= $1 AND resolved_at < $2),
 count(*) FILTER(WHERE pending),count(*) FILTER(WHERE NOT red),count(*) FILTER(WHERE red),count(*) FILTER(WHERE working) FROM grouped`, start, start.AddDate(0, 0, 1)).Scan(&created, &recovered, &open, &warning, &critical, &working)
	if writeError(c, err) {
		return
	}
	stats["eligible"], stats["checked"], stats["unknown_schedule"], stats["failed"] = covered, checked, unknown, failed
	stats["overdue"] = overdue
	stats["warning"], stats["critical"], stats["working"] = warning, critical, working
	stats["new_events"], stats["resolved_events"], stats["unacknowledged"] = created, recovered, open
	c.JSON(http.StatusOK, gin.H{"date": day, "counts": stats})
}

// Page device groups, never individual rows within one gateway. In history, page individual events.
func (s *Service) Events(c *gin.Context) {
	status := c.DefaultQuery("status", "pending")
	switch status {
	case "pending", "active", "all", "resolved", "working", "deferred", "verifying", "inactive":
	default:
		invalid(c, "事件状态无效")
		return
	}
	var device *uuid.UUID
	if v := c.Query("device_id"); v != "" {
		id, err := uuid.Parse(v)
		if err != nil {
			invalid(c, "设备编号无效")
			return
		}
		device = &id
	}
	var owner *uuid.UUID
	if v := c.Query("owner_id"); v != "" {
		id, err := uuid.Parse(v)
		if err != nil {
			invalid(c, "负责人无效")
			return
		}
		owner = &id
	}
	rows, err := s.DB.Query(c.Request.Context(), work+`, matches AS (
 SELECT x.id::text,x.device_id::text,d.name AS device_name,d.asset_no,x.family,x.kind,x.severity,x.metric,x.node_index,x.detail,x.started_at,x.last_seen_at,x.resolved_at,
 x.acknowledged_at,COALESCE(a.name,'') AS acknowledged_by,x.note,x.phase,x.owner,x.owner_id::text,x.due_at,x.revision,
 CASE WHEN $1 IN ('resolved','all','inactive') THEN x.id WHEN $4::uuid IS NOT NULL THEN d.id ELSE x.root_id END::text AS group_id,
 root.name AS gateway_name,root.asset_no AS gateway_asset_no,
 CASE WHEN x.severity='critical' AND x.owner_id IS NULL THEN 0 WHEN x.due_at<=now() THEN 1 WHEN x.severity='critical' THEN 2 ELSE 3 END priority,
 (SELECT ds.id::text FROM data_streams ds WHERE ds.device_id=x.device_id AND ds.id::text=CASE WHEN x.kind='missing' THEN split_part(x.event_key,':',2) WHEN x.kind IN ('range','invalid','zero') THEN split_part(x.event_key,':',3) ELSE '' END LIMIT 1) AS data_stream_id
 FROM work x JOIN devices d ON d.id=x.device_id JOIN devices root ON root.id=x.root_id LEFT JOIN system_admins a ON a.id=x.acknowledged_by
 WHERE ($1='all' OR $1=x.phase OR ($1='active' AND x.phase NOT IN ('inactive','resolved')))
 AND ($2='' OR concat_ws(' ',d.name,d.asset_no,root.name,root.asset_no,x.metric) ILIKE '%'||$2||'%')
 AND ($4::uuid IS NULL OR d.id=$4 OR x.root_id=$4) AND ($5::uuid IS NULL OR x.owner_id=$5) AND ($6='' OR x.kind=$6)
 ), page AS (SELECT group_id,count(*) OVER() AS total, min(priority) AS rank,max(started_at) AS recent FROM matches GROUP BY group_id ORDER BY rank,recent DESC,group_id LIMIT 50 OFFSET $3)
 SELECT m.*,page.total FROM page JOIN matches m USING(group_id) ORDER BY page.rank,page.recent DESC,page.group_id,m.priority,m.started_at DESC,m.id`, status, search(c), offset(c), device, owner, c.Query("kind"))
	if writeError(c, err) {
		return
	}
	defer rows.Close()
	items, err := pgx.CollectRows(rows, pgx.RowToMap)
	if writeError(c, err) {
		return
	}
	var total any = 0
	if len(items) > 0 {
		total = items[0]["total"]
	}
	c.JSON(200, gin.H{"items": items, "total": total})
}

func search(c *gin.Context) string { return strings.TrimSpace(c.Query("q")) }
func offset(c *gin.Context) int {
	page, _ := strconv.Atoi(c.Query("page"))
	return (max(1, min(10000, page)) - 1) * 50
}
func invalid(c *gin.Context, message string) {
	httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, message))
}
func writeError(c *gin.Context, err error) bool {
	if err == nil {
		return false
	}
	httpx.WriteAppError(c, apperr.Wrap(apperr.KindInternal, "巡检请求失败", err))
	return true
}

type Metric struct {
	Family string `json:"family"`
	Code   string `json:"metric_code"`
	Unit   string `json:"unit"`
	Name   string `json:"name"`
}

func (s *Service) Metrics(c *gin.Context) {
	items := []Metric{{"thcpn", "device_battery", "V", "设备电压"}, {"thcpn", "device_signal", "", "设备信号（原始值）"},
		{"carbon", "nee", carbonFluxUnit, "NEE"}, {"carbon", "er", carbonFluxUnit, "ER"}, {"carbon", "gpp", carbonFluxUnit, "GPP"}}
	rows, err := s.DB.Query(c.Request.Context(), `SELECT lower(trim(ds.code)),COALESCE(ds.unit,''),min(ds.name) FROM data_streams ds
 JOIN data_stream_bindings b ON b.data_stream_id=ds.id WHERE ds.type='telemetry' AND ds.status='active' AND ds.purpose='measurement'
 AND b.adapter_code='thcpn_legacy_mysql' AND b.status='active' GROUP BY 1,2 ORDER BY 3,1`)
	if writeError(c, err) {
		return
	}
	defer rows.Close()
	for rows.Next() {
		m := Metric{Family: "thcpn"}
		if writeError(c, rows.Scan(&m.Code, &m.Unit, &m.Name)) {
			return
		}
		items = append(items, m)
	}
	if writeError(c, rows.Err()) {
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}
