package app

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/httpx"
)

// Only gate operational writes. Reads and historical exports keep their existing authorization.
func deviceWriteGate(db *pgxpool.Pool) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		var blocked bool
		var err error
		if sn := c.Param("gateway_sn"); sn != "" {
			src, e := uuid.Parse(c.Param("data_source_id"))
			if e != nil {
				c.Next()
				return
			}
			err = db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM device_source_refs r JOIN devices d ON d.id=r.device_id WHERE r.data_source_id=$1 AND upper(r.external_key)=upper(trim($2::text)) AND (d.status<>'active' OR d.lifecycle_status='retired'))`, src, sn).Scan(&blocked)
		} else {
			id, e := uuid.Parse(c.Param("device_id"))
			if e != nil {
				c.Next()
				return
			}
			err = db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM devices d WHERE (d.id=$1 OR d.id IN (SELECT parent_device_id FROM device_relations WHERE child_device_id=$1 AND status='active')) AND (d.status<>'active' OR d.lifecycle_status='retired'))`, id).Scan(&blocked)
		}
		if err != nil || blocked {
			c.Abort()
			if blocked {
				err = apperr.New(apperr.KindConflict, "设备或所属网关已停用或退役，无法执行操作")
			}
			httpx.WriteAppError(c, err)
			return
		}
		c.Next()
	}
}
