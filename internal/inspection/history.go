package inspection

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"net/http"
)

func (s *Service) History(c *gin.Context) {
	id, err := uuid.Parse(c.Param("device_id"))
	if err != nil {
		invalid(c, "设备编号无效")
		return
	}
	rows, err := s.DB.Query(c.Request.Context(), `WITH history AS (
 SELECT created_at AS at,'设备登记' AS title,name AS detail,'' AS actor,id FROM devices WHERE id=$1
 UNION ALL SELECT e.occurred_at,CASE e.to_status WHEN 'online' THEN '在役' WHEN 'inbound' THEN '待安装' WHEN 'retired' THEN '已退役' WHEN 'installed' THEN '已安装' WHEN 'maintenance' THEN '维护' ELSE '返修' END,e.note,coalesce(a.name,u.name),e.id FROM device_lifecycle_events e LEFT JOIN system_admins a ON a.id=e.admin_id LEFT JOIN users u ON u.id=e.actor_user_id WHERE e.device_id=$1
 UNION ALL SELECT e.created_at,CASE e.status WHEN 'active' THEN '平台启用' ELSE '平台停用' END,e.reason,a.name,e.id FROM device_platform_events e JOIN system_admins a ON a.id=e.actor_id WHERE e.device_id=$1
 UNION ALL SELECT d.assigned_at,'分配组织',w.name,null,d.id FROM device_assignments d JOIN workspaces w ON d.workspace_id=w.id WHERE d.device_id=$1
 UNION ALL SELECT d.unassigned_at,'解除分配',w.name,null,d.id FROM device_assignments d JOIN workspaces w ON d.workspace_id=w.id WHERE d.device_id=$1 AND d.unassigned_at IS NOT NULL
 UNION ALL SELECT r.maintained_at,'现场维护',r.content,coalesce(nullif(r.engineer_name,''),r.recorder_name),r.id FROM device_maintenance_records r WHERE r.device_id=$1
 UNION ALL SELECT detected_at,'巡检异常',concat_ws(' · ',metric,detail),'系统',id FROM device_inspection_events WHERE device_id=$1
 UNION ALL SELECT resolved_at,'自动恢复',metric,'系统',id FROM device_inspection_events WHERE device_id=$1 AND resolved_at IS NOT NULL
 UNION ALL SELECT x.acknowledged_at,'历史确认',concat_ws(' · ',x.metric,nullif(x.note,'')),a.name,x.id FROM device_inspection_events x LEFT JOIN system_admins a ON a.id=x.acknowledged_by WHERE x.device_id=$1 AND x.acknowledged_at IS NOT NULL
 UNION ALL SELECT f.created_at,CASE f.action WHEN 'claim' THEN '认领' WHEN 'assign' THEN '分派' WHEN 'note' THEN '跟进备注' WHEN 'defer' THEN '暂缓' ELSE '关联维护' END,
 concat_ws(' · ',x.metric,o.name,CASE f.note WHEN 'handled' THEN '已处理，待验证' WHEN 'partial' THEN '部分处理' WHEN 'unresolved' THEN '未解决' ELSE nullif(f.note,'') END, to_char(f.due_at AT TIME ZONE 'Asia/Shanghai','下次跟进 YYYY-MM-DD HH24:MI')),a.name,f.id
 FROM device_inspection_actions f JOIN device_inspection_events x ON x.id=f.event_id LEFT JOIN system_admins a ON a.id=f.actor_id LEFT JOIN system_admins o ON o.id=f.owner_id WHERE x.device_id=$1
 UNION ALL SELECT r.returned_at,'回收时的交付档案',concat_ws(' · ',r.dossier->>'installed_on',r.dossier->>'organization',r.dossier->>'project_name',r.dossier->>'contact_name',r.dossier->>'contact_phone',r.profile->>'location_text'),a.name,r.id FROM device_returns r JOIN system_admins a ON a.id=r.admin_id WHERE r.device_id=$1
 ) SELECT at,title,detail,actor,count(*) OVER() AS total FROM history ORDER BY at DESC,id,title LIMIT 50 OFFSET $2`, id, offset(c))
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
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total})
}

func (s *Service) Summary(c *gin.Context) {
	rows, err := s.DB.Query(c.Request.Context(), work+`, status AS (
 SELECT e.id,e.id root,st.checked_at,st.latest_sample_at,st.error FROM eligible e LEFT JOIN device_inspection_state st ON st.device_id=e.id
 UNION ALL SELECT e.id,r.parent_device_id,st.checked_at,st.latest_sample_at,st.error FROM eligible e JOIN device_relations r ON r.child_device_id=e.id AND r.status='active' LEFT JOIN device_inspection_state st ON st.device_id=e.id)
 SELECT s.root::text id,max(s.latest_sample_at) latest, CASE
 WHEN bool_or(w.severity='critical') THEN 'critical' WHEN bool_or(w.id IS NOT NULL) THEN 'warning'
 WHEN bool_or(s.error<>'') THEN 'error' WHEN bool_or(s.checked_at IS NULL) THEN 'pending' ELSE 'normal' END AS state FROM status s LEFT JOIN work w ON w.device_id=s.id AND w.phase NOT IN ('inactive','resolved') GROUP BY s.root ORDER BY s.root LIMIT 10000`)
	if writeError(c, err) {
		return
	}
	defer rows.Close()
	items, err := pgx.CollectRows(rows, pgx.RowToMap)
	if !writeError(c, err) {
		c.JSON(200, gin.H{"items": items})
	}
}
