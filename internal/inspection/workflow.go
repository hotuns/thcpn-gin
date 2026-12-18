package inspection

import (
	"context"
	"errors"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"net/http"
	"strings"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
	"time"
)

// Deadlines change queue membership even when the next check cannot contact the source.
const work = eligible + `, work AS (
 SELECT x.*, CASE WHEN x.resolved_at IS NOT NULL THEN 'resolved'
 WHEN e.id IS NULL OR (x.kind NOT IN ('late','missing') AND NOT EXISTS (SELECT FROM device_inspection_templates t WHERE t.id::text=split_part(x.event_key,':',2) AND t.enabled)) THEN 'inactive'
 WHEN x.due_at<=now() OR a.status='disabled' THEN 'pending' ELSE x.handling END AS phase,
 COALESCE(a.name,'') AS owner, COALESCE(e.family,'') as family,
 COALESCE((SELECT parent_device_id FROM device_relations r WHERE r.child_device_id=x.device_id AND r.status='active' AND r.relation_type='gateway_node' LIMIT 1),x.device_id) AS root_id
 FROM device_inspection_events x LEFT JOIN eligible e ON e.id=x.device_id LEFT JOIN system_admins a ON a.id=x.owner_id
) `

func (s *Service) Engineers(c *gin.Context) {
	rows, err := s.DB.Query(c.Request.Context(), "SELECT id::text,name FROM system_admins WHERE status='active' ORDER BY name,id LIMIT 500")
	if writeError(c, err) {
		return
	}
	defer rows.Close()
	items, err := pgx.CollectRows(rows, pgx.RowToMap)
	if !writeError(c, err) {
		c.JSON(200, gin.H{"items": items})
	}
}

type Target struct {
	ID       uuid.UUID `json:"id"`
	Revision int       `json:"revision"`
}
type Action struct {
	Targets []Target   `json:"targets"`
	Action  string     `json:"action"`
	Owner   *uuid.UUID `json:"owner_id"`
	Due     *time.Time `json:"due_at"`
	Note    string     `json:"note"`
}

func (s *Service) FollowUp(c *gin.Context) {
	actor, ok := auth.ActorFromContext(c)
	if !ok || !actor.IsSystemAdministrator() {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	var body Action
	if c.ShouldBindJSON(&body) != nil {
		invalid(c, "请检查异常、操作和跟进时间")
		return
	}
	entry := audit.FromRequest(c, audit.RecordInput{Action: "inspection.follow_up", ResourceType: "device_inspection_event", Result: audit.ResultSuccess})
	ctx := c.Request.Context()
	n, err := s.followUp(ctx, body, actor.SystemAdministratorID(), entry)
	if err != nil {
		entry.Result = audit.ResultFailure
		entry.Reason = apperr.MessageOf(err)
		if _, auditErr := audit.NewService(s.DB).Record(ctx, entry); writeError(c, auditErr) {
			return
		}
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(200, gin.H{"updated": n, "skipped": len(body.Targets) - n})
}

func (s *Service) followUp(ctx context.Context, body Action, actor uuid.UUID, entry audit.RecordInput) (int, error) {
	bad := func(msg string) (int, error) { return 0, apperr.New(apperr.KindInvalidArgument, msg) }
	body.Note = strings.TrimSpace(body.Note)
	if len(body.Targets) < 1 || len(body.Targets) > 1000 || len([]rune(body.Note)) > 500 {
		return bad("每次选择 1–1000 条异常，备注最多 500 字")
	}
	if body.Due != nil && !body.Due.After(time.Now()) {
		return bad("下次跟进时间必须晚于当前时间")
	}
	switch body.Action {
	case "claim":
		body.Owner = &actor
	case "assign":
		if body.Owner == nil {
			return bad("请选择负责人")
		}
	case "defer":
		if body.Note == "" || body.Due == nil {
			return bad("暂缓需要原因和截止时间")
		}
		body.Owner = nil
	case "note":
		if body.Note == "" {
			return bad("请填写处理备注")
		}
		body.Owner = nil
		body.Due = nil
	default:
		return bad("不支持的跟进操作")
	}
	ids := []uuid.UUID{}
	revisions := []int32{}
	seen := map[uuid.UUID]bool{}
	for _, t := range body.Targets {
		if t.ID == uuid.Nil || seen[t.ID] || t.Revision < 0 || int(int32(t.Revision)) != t.Revision {
			return bad("所选异常标识无效或重复")
		}
		seen[t.ID] = true
		ids = append(ids, t.ID)
		revisions = append(revisions, int32(t.Revision))
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	if body.Owner != nil {
		var name string
		err = tx.QueryRow(ctx, "SELECT name FROM system_admins WHERE id=$1 AND status='active' FOR SHARE", body.Owner).Scan(&name)
		if errors.Is(err, pgx.ErrNoRows) {
			return bad("负责人不可用")
		}
		if err != nil {
			return 0, err
		}
	}
	tag, err := tx.Exec(ctx, work+`, selected AS (
 SELECT x.id,x.revision FROM device_inspection_events x JOIN unnest($1::uuid[],$2::integer[]) target(id,rev) ON x.id=target.id AND x.revision=target.rev
 JOIN work w ON w.id=x.id WHERE x.resolved_at IS NULL AND w.phase NOT IN ('inactive','resolved')
 AND ($3<>'claim' OR x.owner_id IS NULL OR x.owner_id=$4 OR w.phase='pending') ORDER BY x.id FOR UPDATE OF x
 ), changed AS (
 UPDATE device_inspection_events x SET revision=x.revision+1,owner_id=COALESCE($4::uuid,x.owner_id),
 handling=CASE $3 WHEN 'note' THEN x.handling WHEN 'defer' THEN 'deferred' ELSE 'working' END,
 due_at=CASE WHEN $3='note' THEN x.due_at ELSE $5::timestamptz END
 FROM selected t WHERE x.id=t.id AND x.revision=t.revision AND x.resolved_at IS NULL RETURNING x.*)
 INSERT INTO device_inspection_actions(event_id,action,actor_id,owner_id,due_at,note) SELECT id,$3,$6,owner_id,due_at,$7 FROM changed`, ids, revisions, body.Action, body.Owner, body.Due, actor, body.Note)
	if err != nil {
		return 0, err
	}
	entry.Reason = body.Action
	if _, err = audit.RecordTx(ctx, tx, entry); err != nil {
		return 0, err
	}
	return int(tag.RowsAffected()), tx.Commit(ctx)
}

// Called in the visit transaction after locking the device. Reject the whole link if a target changed.
func LinkMaintenance(ctx context.Context, tx pgx.Tx, device, visit, actor, engineer uuid.UUID, ids []uuid.UUID, outcome string, at time.Time) error {
	if len(ids) == 0 {
		return nil
	}
	tag, err := tx.Exec(ctx, work+`, selected AS (
 SELECT x.id FROM device_inspection_events x JOIN work w ON w.id=x.id WHERE x.device_id=$1 AND x.id=ANY($2::uuid[])
 AND w.phase NOT IN ('inactive','resolved') AND x.resolved_at IS NULL AND x.started_at<=$3 ORDER BY x.id FOR UPDATE OF x
 ), changed AS (
 UPDATE device_inspection_events x SET revision=x.revision+1,owner_id=COALESCE(x.owner_id,$4),
 handling=CASE WHEN $5='handled' THEN 'verifying' ELSE 'working' END,
 due_at=CASE WHEN $5='handled' THEN now()+interval '24 hours' END,
 verify_after=GREATEST(x.verify_after,$3)
 FROM selected s WHERE x.id=s.id AND x.resolved_at IS NULL RETURNING x.*)
 INSERT INTO device_inspection_actions(event_id,action,actor_id,owner_id,due_at,maintenance_id,note)
 SELECT id,'maintenance',$6,owner_id,due_at,$7,$5 FROM changed`, device, ids, at, engineer, outcome, actor, visit)
	if err != nil {
		return err
	}
	if int(tag.RowsAffected()) != len(ids) {
		return apperr.New(apperr.KindConflict, "所选异常不属于该设备、已失效、重复或晚于维护时间，请刷新后重选")
	}
	return nil
}
