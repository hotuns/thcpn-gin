package assistant

import (
	"context"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/systemsettings"
	"time"
)

var beijing = time.FixedZone("Asia/Shanghai", 8*3600)

type meter struct {
	Calls, Unmetered int
	Input, Output    int64
}
type Usage struct {
	WorkspaceID  uuid.UUID  `json:"workspace_id"`
	Name         string     `json:"name"`
	Questions    int        `json:"questions"`
	Succeeded    int        `json:"succeeded"`
	Pending      int        `json:"pending"`
	Calls        int        `json:"calls"`
	Unmetered    int        `json:"unmetered"`
	InputTokens  int64      `json:"input_tokens"`
	OutputTokens int64      `json:"output_tokens"`
	LastAt       *time.Time `json:"last_at,omitempty"`
}

// Serialize admission only. No connection or lock is held during model inference.
func reserve(ctx context.Context, db *pgxpool.Pool, w, user uuid.UUID, v systemsettings.AssistantSettings) (uuid.UUID, error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,78))`, w.String()); err != nil {
		return uuid.Nil, err
	}
	var used, recent, running int
	err = tx.QueryRow(ctx, `SELECT
 count(*) FILTER(WHERE started_at >= date_trunc('month',now(),'Asia/Shanghai') AND (success OR (finished_at IS NULL AND started_at>now()-interval '2 minutes'))),
 count(*) FILTER(WHERE started_at>now()-interval '1 minute'),
 count(*) FILTER(WHERE finished_at IS NULL AND started_at>now()-interval '2 minutes' AND user_id=$2)
 FROM assistant_usage WHERE workspace_id=$1 AND started_at>=least(date_trunc('month',now(),'Asia/Shanghai'),now()-interval '2 minutes')`, w, user).Scan(&used, &recent, &running)
	if err != nil {
		return uuid.Nil, err
	}
	if v.MonthlyLimit > 0 && used >= v.MonthlyLimit {
		return uuid.Nil, apperr.New(apperr.KindRateLimited, "本组织本月的智能助手提问额度已用完，请联系管理员")
	}
	if recent >= 20 || running >= 2 {
		return uuid.Nil, apperr.New(apperr.KindRateLimited, "智能助手请求频繁，请稍后再试")
	}
	var id uuid.UUID
	err = tx.QueryRow(ctx, `INSERT INTO assistant_usage(workspace_id,user_id,model) VALUES($1,$2,$3) RETURNING id`, w, user, v.Model).Scan(&id)
	if err != nil {
		return uuid.Nil, err
	}
	return id, tx.Commit(ctx)
}
func finish(ctx context.Context, db *pgxpool.Pool, id uuid.UUID, m meter, ok bool) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 4*time.Second)
	defer cancel()
	_, err := db.Exec(ctx, `UPDATE assistant_usage SET finished_at=now(),success=$2,calls=$3,unmetered=$4,input_tokens=$5,output_tokens=$6 WHERE id=$1`, id, ok, m.Calls, m.Unmetered, m.Input, m.Output)
	return err
}
func report(ctx context.Context, db *pgxpool.Pool, start time.Time, search string, page int) ([]Usage, int, error) {
	rows, err := db.Query(ctx, `WITH usage AS (
 SELECT workspace_id,count(*) questions,count(*) FILTER(WHERE success) succeeded,
 count(*) FILTER(WHERE finished_at IS NULL AND started_at>now()-interval '2 minutes') pending,
 sum(calls) calls,sum(unmetered) missing,sum(input_tokens)::bigint input,sum(output_tokens)::bigint output,max(started_at) last_at
 FROM assistant_usage WHERE started_at >= $1 AND started_at < $2 GROUP BY workspace_id)
 SELECT w.id,w.name,coalesce(questions,0),coalesce(succeeded,0),coalesce(pending,0),coalesce(calls,0),coalesce(missing,0),coalesce(input,0),coalesce(output,0),last_at,count(*) OVER()
 FROM workspaces w LEFT JOIN usage u ON u.workspace_id=w.id WHERE strpos(lower(w.name),lower($3))>0
 ORDER BY questions DESC NULLS LAST, w.name,w.id LIMIT 20 OFFSET $4`, start, start.AddDate(0, 1, 0), search, (page-1)*20)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []Usage{}
	total := 0
	for rows.Next() {
		var x Usage
		if err = rows.Scan(&x.WorkspaceID, &x.Name, &x.Questions, &x.Succeeded, &x.Pending, &x.Calls, &x.Unmetered, &x.InputTokens, &x.OutputTokens, &x.LastAt, &total); err != nil {
			return nil, 0, err
		}
		items = append(items, x)
	}
	return items, total, rows.Err()
}
