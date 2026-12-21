package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/httpx"
)

type Conversation struct {
	ID        uuid.UUID `json:"id"`
	Title     string    `json:"title"`
	Revision  int       `json:"revision"`
	UpdatedAt time.Time `json:"updated_at"`
}
type storedTurn struct {
	Turn
	Scope     json.RawMessage `json:"scope"`
	CreatedAt time.Time       `json:"created_at"`
	Revision  int             `json:"revision"`
}
type transcript struct {
	Conversation
	Turns   []storedTurn `json:"turns"`
	HasMore bool         `json:"has_more"`
}

func changed() error {
	return apperr.New(apperr.KindConflict, "会话已更改或删除，请重新打开历史会话")
}

// Do not serialize the entire Question: in particular do not duplicate history,
// keep provider payloads, or persist the raw series returned to the browser.
func queryScope(q Question) map[string]any {
	s := make(map[string]any)
	if q.DeviceID != uuid.Nil {
		s["device_id"] = q.DeviceID
	}
	if q.Node != "" {
		s["node"] = q.Node
	}
	if q.Field != "" {
		s["field"] = q.Field
	}
	if len(q.Metrics) > 0 {
		s["metrics"] = q.Metrics
	}
	if len(q.Comparison) > 0 {
		s["comparison"] = q.Comparison
	}
	if q.Start != "" && q.End != "" {
		s["start"] = q.Start
		s["end"] = q.End
	}
	return s
}

// No transaction/connection held across a model request. A stale response must
// never overwrite another tab's changes or recreate a deleted conversation.
func (s *Service) saveTurn(ctx context.Context, user, org uuid.UUID, q Question, answer string) (*Conversation, error) {
	if !s.can(ctx, user, org, "workspace", "workspace.view") {
		return nil, apperr.New(apperr.KindPermissionDenied, "无权访问此组织")
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var row pgx.Row
	if q.ConversationID == uuid.Nil {
		title := []rune(strings.Join(strings.Fields(q.Text), " "))
		row = tx.QueryRow(ctx, `INSERT INTO assistant_conversations(user_id,workspace_id,title) VALUES ($1,$2,$3) RETURNING id,title,revision,updated_at`, user, org, string(title[:min(60, len(title))]))
	} else {
		row = tx.QueryRow(ctx, `UPDATE assistant_conversations SET revision=revision+1,updated_at=now()
    WHERE user_id=$1 AND workspace_id=$2 AND id=$3 AND revision=$4 RETURNING id,title,revision,updated_at`, user, org, q.ConversationID, q.Revision)
	}
	var item Conversation
	err = row.Scan(&item.ID, &item.Title, &item.Revision, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, changed()
	}
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO assistant_turns(conversation_id,revision,question,answer,scope) VALUES ($1,$2,$3,$4,$5)`, item.ID, item.Revision, q.Text, answer, queryScope(q))
	if err != nil {
		return nil, err
	}
	return &item, tx.Commit(ctx)
}

func (s *Service) readThread(ctx context.Context, user, org, id uuid.UUID, before, limit int) (transcript, error) {
	var out transcript
	rows, err := s.DB.Query(ctx, `SELECT c.id,c.title,c.revision,c.updated_at,t.question,t.answer,t.scope,t.created_at,t.revision
 FROM assistant_conversations c JOIN assistant_turns t ON t.conversation_id=c.id
 WHERE c.user_id=$1 AND c.workspace_id=$2 AND c.id=$3 AND ($4::int=0 OR t.revision<$4)
 ORDER BY t.revision DESC LIMIT $5`, user, org, id, before, limit+1)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(out.Turns) == limit {
			out.HasMore = true
			break
		}
		var t storedTurn
		if err = rows.Scan(&out.ID, &out.Title, &out.Revision, &out.UpdatedAt, &t.Question, &t.Answer, &t.Scope, &t.CreatedAt, &t.Revision); err != nil {
			return out, err
		}
		out.Turns = append(out.Turns, t)
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	if len(out.Turns) == 0 {
		return out, apperr.New(apperr.KindNotFound, "找不到此会话")
	}
	for i, j := 0, len(out.Turns)-1; i < j; i, j = i+1, j-1 {
		out.Turns[i], out.Turns[j] = out.Turns[j], out.Turns[i]
	}
	return out, nil
}
func (s *Service) recent(ctx context.Context, user, org uuid.UUID, q Question) ([]Turn, error) {
	thread, err := s.readThread(ctx, user, org, q.ConversationID, 0, 4)
	if err != nil {
		return nil, err
	}
	if thread.Revision != q.Revision {
		return nil, changed()
	}
	turns := make([]Turn, 0, len(thread.Turns))
	for _, t := range thread.Turns {
		a := []rune(t.Answer)
		turns = append(turns, Turn{Question: t.Question, Answer: string(a[:min(1200, len(a))])})
	}
	return turns, nil
}
func (s *Service) listThreads(ctx context.Context, user, org uuid.UUID, search string, page int) (gin.H, error) {
	rows, err := s.DB.Query(ctx, `SELECT id,title,revision,updated_at FROM assistant_conversations
 WHERE user_id=$1 AND workspace_id=$2 AND strpos(lower(title),lower($3))>0
 ORDER BY updated_at DESC,id DESC LIMIT 21 OFFSET $4`, user, org, search, (page-1)*20)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Conversation])
	if err != nil {
		return nil, err
	}
	return gin.H{"items": items[:min(20, len(items))], "has_more": len(items) > 20}, nil
}
func (s *Service) conversations(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	a, ok := auth.ActorFromContext(c)
	if !ok {
		httpx.WriteAppError(c, apperr.New(apperr.KindUnauthorized, "请登录"))
		return
	}
	org, err := uuid.Parse(c.Param("workspace_id"))
	ctx := c.Request.Context()
	if err != nil || !s.can(ctx, a.UserID, org, "workspace", "workspace.view") {
		httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "无权访问此组织"))
		return
	}
	v, err := s.historyRequest(c, a.UserID, org)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(200, v)
}
func (s *Service) historyRequest(c *gin.Context, user, org uuid.UUID) (any, error) {
	ctx := c.Request.Context()
	bad := apperr.New(apperr.KindInvalidArgument, "请检查会话、版本和分页参数")
	if c.Param("conversation_id") == "" {
		page, e := strconv.Atoi(c.DefaultQuery("page", "1"))
		search := strings.TrimSpace(c.Query("search"))
		if e != nil || page < 1 || page > 100000 || utf8.RuneCountInString(search) > 60 {
			return nil, bad
		}
		return s.listThreads(ctx, user, org, search, page)
	}
	id, e := uuid.Parse(c.Param("conversation_id"))
	if e != nil {
		return nil, bad
	}
	switch c.Request.Method {
	case http.MethodGet:
		before, err := strconv.ParseInt(c.DefaultQuery("before", "0"), 10, 32)
		if err != nil || before < 0 {
			return nil, bad
		}
		return s.readThread(ctx, user, org, id, int(before), 20)
	case http.MethodDelete:
		rev, err := strconv.ParseInt(c.Query("revision"), 10, 32)
		if err != nil || rev < 1 {
			return nil, bad
		}
		tag, err := s.DB.Exec(ctx, `DELETE FROM assistant_conversations WHERE user_id=$1 AND workspace_id=$2 AND id=$3 AND revision=$4`, user, org, id, rev)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() != 1 {
			return nil, changed()
		}
		return gin.H{"deleted": true}, nil
	case http.MethodPatch:
		var in struct {
			Title    string `json:"title"`
			Revision int    `json:"revision"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
		if c.ShouldBindJSON(&in) != nil || in.Revision < 1 {
			return nil, bad
		}
		title := strings.Join(strings.Fields(in.Title), " ")
		if title == "" || utf8.RuneCountInString(title) > 60 || strings.ContainsRune(title, 0) {
			return nil, apperr.New(apperr.KindInvalidArgument, "会话名称应为 1 至 60 个字")
		}
		var v Conversation
		err := s.DB.QueryRow(ctx, `UPDATE assistant_conversations SET title=$5,revision=revision+1,updated_at=now()
  WHERE user_id=$1 AND workspace_id=$2 AND id=$3 AND revision=$4 RETURNING id,title,revision,updated_at`, user, org, id, in.Revision, title).Scan(&v.ID, &v.Title, &v.Revision, &v.UpdatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, changed()
		}
		return v, err
	}
	return nil, bad
}
