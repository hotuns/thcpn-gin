package datastream

import (
	"context"
	"errors"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/standardmetric"
)

type Standard struct {
	Code     string `json:"code"`
	Name     string `json:"name"`
	Unit     string `json:"unit"`
	ShortKey string `json:"short_key"`
	Enabled  bool   `json:"enabled"`
	Revision int    `json:"revision"`
}

var standardCode = regexp.MustCompile("^[a-z][a-z0-9_]{0,63}$")
var shortKey = regexp.MustCompile("^[a-z][a-z0-9]{0,7}$")

func (s *Service) Standards(ctx context.Context) ([]Standard, error) {
	rows, err := s.db.Query(ctx, `SELECT code,name,unit,short_key,enabled,revision FROM standard_metrics ORDER BY enabled DESC,code LIMIT 1001`)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Standard])
	if len(items) > 1000 {
		return nil, apperr.New(apperr.KindInvalidArgument, "标准指标目录已超出 1000 项，请联系管理员")
	}
	return items, err
}

func (s *Service) SaveStandard(ctx context.Context, m Standard, entry audit.RecordInput) (Standard, error) {
	m.Name = strings.TrimSpace(m.Name)
	m.Unit = strings.TrimSpace(m.Unit)
	if !standardCode.MatchString(m.Code) || !shortKey.MatchString(m.ShortKey) || m.Name == "" || m.Unit == "" || utf8.RuneCountInString(m.Name) > 100 || utf8.RuneCountInString(m.Unit) > 40 || m.Revision < 0 {
		return m, apperr.New(apperr.KindInvalidArgument, "请检查名称、单位和编码，推荐 Key 限 1–8 位小写字母或数字，以字母开头")
	}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if m.Revision == 0 {
			if _, err := tx.Exec(ctx, "LOCK TABLE standard_metrics IN SHARE ROW EXCLUSIVE MODE"); err != nil {
				return err
			}
			err := tx.QueryRow(ctx, `INSERT INTO standard_metrics(code,name,unit,short_key,enabled)
 SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM standard_metrics)<1000 RETURNING revision`, m.Code, m.Name, m.Unit, m.ShortKey, m.Enabled).Scan(&m.Revision)
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.New(apperr.KindConflict, "标准指标目录最多 1000 项")
			}
			if err != nil {
				return err
			}
		} else {
			err := tx.QueryRow(ctx, `UPDATE standard_metrics SET name=$2,short_key=$3,enabled=$4,revision=revision+1
 WHERE code=$1 AND revision=$5 AND unit=$6 RETURNING revision`, m.Code, m.Name, m.ShortKey, m.Enabled, m.Revision, m.Unit).Scan(&m.Revision)
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.New(apperr.KindConflict, "标准指标已变化或单位不一致，请刷新后再试")
			}
			if err != nil {
				return err
			}
		}
		entry.Reason = m.Code
		_, err := audit.RecordTx(ctx, tx, entry)
		return err
	})
	var pgerr *pgconn.PgError
	if errors.As(err, &pgerr) && pgerr.Code == "23505" {
		return m, apperr.New(apperr.KindConflict, "标准编码或指标名称与单位组合已存在")
	}
	return m, err
}

func (s *Service) enrich(ctx context.Context, items []DataStream) error {
	if err := s.imageTypes(ctx, items); err != nil {
		return err
	}
	var ids []uuid.UUID
	for _, x := range items {
		if x.Type == "telemetry" && x.Purpose == "measurement" {
			ids = append(ids, x.ID)
		}
	}
	details, err := standardmetric.Lookup(ctx, s.db, ids)
	if err != nil {
		return err
	}
	for i := range items {
		items[i].Observation = details[items[i].ID]
	}
	return nil
}

// ActiveNodeStreams fetches a whole gateway in a bounded number of queries.
// The owner first resolves the gateway's children; no extra devices are added here.
func (s *Service) ActiveNodeStreams(ctx context.Context, devices []uuid.UUID) (map[uuid.UUID][]DataStream, error) {
	groups := map[uuid.UUID][]DataStream{}
	if len(devices) == 0 {
		return groups, nil
	}
	rows, err := s.db.Query(ctx, `SELECT ds.id,ds.device_id,ds.code,ds.name,ds.type,ds.unit,ds.status,ds.created_by,
    ds.created_at,ds.updated_at,ds.purpose,EXISTS(SELECT FROM computed_data_streams c WHERE c.data_stream_id=ds.id)
    FROM data_streams ds WHERE ds.device_id=ANY($1::uuid[]) AND ds.type='telemetry' AND ds.status='active'
    ORDER BY ds.created_at DESC,ds.id DESC`, devices)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "读取节点数据流失败", err)
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (DataStream, error) {
		var x DataStream
		err := row.Scan(&x.ID, &x.DeviceID, &x.Code, &x.Name, &x.Type, &x.Unit, &x.Status, &x.CreatedBy, &x.CreatedAt, &x.UpdatedAt, &x.Purpose, &x.Computed)
		return x, err
	})
	if err != nil {
		return nil, err
	}
	if err := s.enrich(ctx, items); err != nil {
		return nil, err
	}
	for _, x := range items {
		groups[x.DeviceID] = append(groups[x.DeviceID], x)
	}
	return groups, nil
}

type StreamField struct {
	ID          uuid.UUID                  `json:"stream_id"`
	DeviceID    uuid.UUID                  `json:"device_id"`
	DeviceName  string                     `json:"device_name"`
	Asset       string                     `json:"asset_no"`
	Code        string                     `json:"code"`
	Name        string                     `json:"name"`
	Unit        string                     `json:"unit"`
	Observation standardmetric.Observation `json:"observation"`
	Suggestion  *standardmetric.Details    `json:"suggestion,omitempty"`
}
type FieldChange struct {
	ID       uuid.UUID `json:"stream_id"`
	Revision int       `json:"revision"`
	Code     string    `json:"code"`
	Name     string    `json:"name"`
	Unit     string    `json:"unit"`
	standardmetric.Details
}

func (s *Service) StreamFields(ctx context.Context, q, standard string, device *uuid.UUID, page, size int) ([]StreamField, int, error) {
	if page < 1 || page > 1000000 || size < 1 || size > 100 {
		return nil, 0, apperr.New(apperr.KindInvalidArgument, "分页范围无效，每页最多 100 条")
	}
	rows, err := s.db.Query(ctx, `SELECT ds.id,d.id,d.name,COALESCE(d.asset_no,''),ds.code,ds.name,COALESCE(ds.unit,''),`+standardmetric.Columns+`,count(*) OVER()
 FROM data_streams ds JOIN devices d ON d.id=ds.device_id LEFT JOIN stream_observations o ON o.stream_id=ds.id
 LEFT JOIN standard_metrics m ON m.code=o.standard_code
 WHERE ds.status='active' AND ds.type='telemetry' AND ds.purpose='measurement'
 AND ($1='' OR strpos(lower(concat_ws(' ',d.name,d.asset_no,ds.name,ds.code,o.position_text)),lower($1))>0)
 AND ($2='' OR ($2='-' AND o.standard_code IS NULL) OR o.standard_code=$2)
 AND ($3::uuid IS NULL OR d.id=$3 OR EXISTS (
     SELECT FROM device_relations r WHERE r.parent_device_id=$3 AND r.child_device_id=d.id
       AND r.relation_type='gateway_node' AND r.status='active'))
 ORDER BY d.asset_no,ds.name,ds.id LIMIT $4 OFFSET $5`, strings.TrimSpace(q), standard, device, size, (page-1)*size)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	total := 0
	items := []StreamField{}
	for rows.Next() {
		var x StreamField
		o := &x.Observation
		if err := rows.Scan(&x.ID, &x.DeviceID, &x.DeviceName, &x.Asset, &x.Code, &x.Name, &x.Unit, &o.Code, &o.Position, &o.Depth, &o.Height, &o.Name, &o.Unit, &o.Origin, &o.Revision, &total); err != nil {
			return nil, 0, err
		}
		if o.Revision == 0 {
			x.Suggestion = suggest(x.Name, x.Unit)
		}
		items = append(items, x)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	var active map[string]bool
	for i := range items {
		if items[i].Suggestion == nil {
			continue
		}
		if active == nil {
			active = map[string]bool{}
			standards, err := s.Standards(ctx)
			if err != nil {
				return nil, 0, err
			}
			for _, m := range standards {
				active[m.Code] = m.Enabled
			}
		}
		if !active[items[i].Suggestion.Code] {
			items[i].Suggestion = nil
		}
	}
	return items, total, nil
}

func (s *Service) SaveFields(ctx context.Context, batch []FieldChange, entry audit.RecordInput) error {
	if len(batch) == 0 || len(batch) > 100 {
		return apperr.New(apperr.KindInvalidArgument, "每次可确认 1–100 条数据流")
	}
	sort.Slice(batch, func(i, j int) bool { return batch[i].ID.String() < batch[j].ID.String() })
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var codes []string
		for i, x := range batch {
			if err := x.Validate(); err != nil {
				return err
			}
			if x.ID == uuid.Nil || i > 0 && batch[i-1].ID == x.ID {
				return apperr.New(apperr.KindInvalidArgument, "请选择不同的数据流")
			}
			var prev string
			var rev int
			err := tx.QueryRow(ctx, `SELECT id FROM data_streams WHERE id=$1 AND name=$2 AND code=$3 AND coalesce(unit,'')=$4
 AND type='telemetry' AND purpose='measurement' AND status='active' FOR UPDATE`, x.ID, x.Name, x.Code, x.Unit).Scan(&x.ID)
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.New(apperr.KindConflict, "数据流已经变化，请刷新后再试")
			}
			if err != nil {
				return err
			}
			err = tx.QueryRow(ctx, `SELECT coalesce(standard_code,''),revision FROM stream_observations WHERE stream_id=$1 FOR UPDATE`, x.ID).Scan(&prev, &rev)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			if rev != x.Revision {
				return apperr.New(apperr.KindConflict, "关联已被修改，请刷新后再试")
			}
			if prev != x.Details.Code {
				codes = append(codes, x.Details.Code)
			}
		}
		if err := standardmetric.ValidateCodes(ctx, tx, codes...); err != nil {
			return err
		}
		for _, x := range batch {
			_, err := tx.Exec(ctx, `INSERT INTO stream_observations(stream_id,standard_code,position_text,depth_cm,height_cm,origin)
 VALUES ($1,NULLIF($2,''),$3,$4,$5,'manual')
 ON CONFLICT(stream_id) DO UPDATE SET standard_code=EXCLUDED.standard_code,position_text=EXCLUDED.position_text,
 depth_cm=EXCLUDED.depth_cm,height_cm=EXCLUDED.height_cm,origin='manual',revision=stream_observations.revision+1,updated_at=now()`,
				x.ID, x.Details.Code, strings.TrimSpace(x.Position), x.Depth, x.Height)
			if err != nil {
				return err
			}
			entry.ResourceID = &x.ID
			entry.Reason = "standard_code=" + x.Details.Code
			if _, err := audit.RecordTx(ctx, tx, entry); err != nil {
				return err
			}
		}
		return nil
	})
}
