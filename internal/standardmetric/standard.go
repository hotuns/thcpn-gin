// Package standardmetric handles platform-only metadata shared by template
// editors and stream projections. It never alters readings or device commands.
package standardmetric

import (
	"context"
	"math"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
)

type Details struct {
	Code     string   `json:"standard_code,omitempty"`
	Position string   `json:"position,omitempty"`
	Depth    *float64 `json:"depth_cm,omitempty"`
	Height   *float64 `json:"height_cm,omitempty"`
}

type Default struct {
	Key string `json:"key"`
	Details
}

type Observation struct {
	Details
	Name     string `json:"standard_name,omitempty"`
	Unit     string `json:"standard_unit,omitempty"`
	Origin   string `json:"origin"`
	Revision int    `json:"revision"`
}

func (d Details) Validate() error {
	if utf8.RuneCountInString(d.Position) > 100 {
		return apperr.New(apperr.KindInvalidArgument, "测量位置最多 100 个字符")
	}
	for _, n := range []*float64{d.Depth, d.Height} {
		if n != nil && (*n < 0 || *n > 1000000 || math.IsNaN(*n)) {
			return apperr.New(apperr.KindInvalidArgument, "深度和高度须为 0 至 1000000 厘米")
		}
	}
	return nil
}

// Columns is shared by catalog and authorized stream projections (aliases o and m).
const Columns = `COALESCE(o.standard_code,''),COALESCE(o.position_text,''),o.depth_cm,o.height_cm,
 COALESCE(m.name,''),COALESCE(m.unit,''),COALESCE(o.origin,''),COALESCE(o.revision,0)`

type Queryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

// Lookup accepts only IDs already authorized by the caller.
func Lookup(ctx context.Context, db Queryer, ids []uuid.UUID) (map[uuid.UUID]*Observation, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := db.Query(ctx, `SELECT o.stream_id,`+Columns+` FROM stream_observations o LEFT JOIN standard_metrics m ON m.code=o.standard_code WHERE o.stream_id=ANY($1::uuid[])`, ids)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "读取观测关联失败", err)
	}
	defer rows.Close()
	items := map[uuid.UUID]*Observation{}
	for rows.Next() {
		var id uuid.UUID
		var o Observation
		if err := rows.Scan(&id, &o.Code, &o.Position, &o.Depth, &o.Height, &o.Name, &o.Unit, &o.Origin, &o.Revision); err != nil {
			return nil, err
		}
		items[id] = &o
	}
	return items, rows.Err()
}

type Reader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func ValidateCodes(ctx context.Context, db Reader, codes ...string) error {
	set := map[string]bool{}
	var ids []string
	for _, code := range codes {
		if code != "" && !set[code] {
			ids = append(ids, code)
			set[code] = true
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var n int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM standard_metrics WHERE enabled AND code=ANY($1::text[])`, ids).Scan(&n); err != nil {
		return apperr.Wrap(apperr.KindInternal, "读取标准观测指标失败", err)
	}
	if n != len(ids) {
		return apperr.New(apperr.KindInvalidArgument, "标准观测指标已停用或不存在，请重新选择")
	}
	return nil
}

// Defaults fill a gap once. Manual edits, including an explicit clear, win on every later sync.
func Inherit(ctx context.Context, tx pgx.Tx, stream uuid.UUID, d Details) error {
	if d.Code == "" && d.Position == "" && d.Depth == nil && d.Height == nil {
		return nil
	}
	if err := d.Validate(); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO stream_observations(stream_id,standard_code,position_text,depth_cm,height_cm,origin)
 SELECT id,NULLIF($2,''),$3,$4,$5,'template' FROM data_streams
 WHERE id=$1 AND type='telemetry' AND purpose='measurement' AND status='active'
 AND ($2='' OR EXISTS (SELECT FROM standard_metrics WHERE code=$2 AND enabled))
 ON CONFLICT(stream_id) DO NOTHING`, stream, d.Code, strings.TrimSpace(d.Position), d.Depth, d.Height)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "保存观测指标关联失败", err)
	}
	return nil
}
