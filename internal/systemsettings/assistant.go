package systemsettings

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"net/url"
	"strings"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
)

type AssistantSettings struct {
	Enabled      bool   `json:"enabled"`
	Endpoint     string `json:"endpoint"`
	Model        string `json:"model"`
	Configured   bool   `json:"configured"`
	MonthlyLimit int    `json:"monthly_limit"`
}
type AssistantInput struct {
	AssistantSettings
	APIKey string `json:"api_key"`
}

func (s *Service) AssistantSettings(ctx context.Context) (AssistantSettings, error) {
	var v AssistantSettings
	err := s.db.QueryRow(ctx, `SELECT enabled,endpoint,model,monthly_limit FROM assistant_settings WHERE singleton`).Scan(&v.Enabled, &v.Endpoint, &v.Model, &v.MonthlyLimit)
	if errors.Is(err, pgx.ErrNoRows) {
		return AssistantSettings{MonthlyLimit: 100}, nil
	}
	v.Configured = err == nil
	return v, err
}
func (s *Service) AssistantCredentials(ctx context.Context) (AssistantSettings, string, error) {
	var v AssistantSettings
	var sealed []byte
	err := s.db.QueryRow(ctx, `SELECT enabled,endpoint,model,monthly_limit,sealed_key FROM assistant_settings WHERE singleton AND enabled`).Scan(&v.Enabled, &v.Endpoint, &v.Model, &v.MonthlyLimit, &sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return v, "", apperr.New(apperr.KindConflict, "智能观测助手尚未启用")
	}
	if err != nil || s.assistantCipher == nil {
		return v, "", errors.New("assistant credentials unavailable")
	}
	key, err := s.assistantCipher.Open(nil, nil, sealed, []byte(v.Endpoint))
	if err != nil {
		return v, "", errors.New("assistant credentials unavailable")
	}
	return v, string(key), nil
}
func (s *Service) SaveAssistant(ctx context.Context, input AssistantInput, clear bool, actor Actor) (AssistantSettings, error) {
	if actor.ID == uuid.Nil {
		return AssistantSettings{}, apperr.New(apperr.KindUnauthorized, "administrator required")
	}
	v := input.AssistantSettings
	v.Endpoint = strings.TrimRight(strings.TrimSpace(v.Endpoint), "/")
	v.Model = strings.TrimSpace(v.Model)
	key := strings.TrimSpace(input.APIKey)
	var sealed []byte
	if !clear {
		u, err := url.Parse(v.Endpoint)
		if err != nil || len(v.Endpoint) > 500 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.ContainsAny(v.Endpoint, "# ") {
			return AssistantSettings{}, apperr.New(apperr.KindInvalidArgument, "请输入不含凭据、参数和锚点的 HTTPS API 地址")
		}
		if v.Model == "" || len(v.Model) > 160 || strings.ContainsAny(v.Model, "\r\n") || len(key) > 4096 || strings.ContainsAny(key, "\r\n\t ") || v.MonthlyLimit < 0 || v.MonthlyLimit > 1000000 {
			return AssistantSettings{}, apperr.New(apperr.KindInvalidArgument, "请检查模型名称、API Key 和每月额度")
		}
		if key != "" {
			if s.assistantCipher == nil {
				return AssistantSettings{}, errors.New("encryption unavailable")
			}
			sealed = s.assistantCipher.Seal(nil, nil, []byte(key), []byte(v.Endpoint))
		}
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return AssistantSettings{}, err
	}
	defer tx.Rollback(ctx)
	reason := "更新智能观测助手配置"
	if clear {
		_, err = tx.Exec(ctx, "DELETE FROM assistant_settings WHERE singleton")
		reason = "清除智能观测助手配置"
	} else {
		if key == "" {
			// Never forward a saved credential to another endpoint, even in a concurrent edit.
			err = tx.QueryRow(ctx, `SELECT sealed_key FROM assistant_settings WHERE singleton AND endpoint=$1 FOR UPDATE`, v.Endpoint).Scan(&sealed)
			if errors.Is(err, pgx.ErrNoRows) {
				return AssistantSettings{}, apperr.New(apperr.KindInvalidArgument, "首次配置或更改 API 地址时必须填写 API Key")
			}
			if err != nil {
				return AssistantSettings{}, err
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO assistant_settings(enabled,endpoint,model,sealed_key,monthly_limit,updated_by) VALUES($1,$2,$3,$4,$5,$6)
  ON CONFLICT(singleton) DO UPDATE SET enabled=excluded.enabled,endpoint=excluded.endpoint,model=excluded.model,sealed_key=excluded.sealed_key,monthly_limit=excluded.monthly_limit,updated_by=excluded.updated_by,updated_at=now()`, v.Enabled, v.Endpoint, v.Model, sealed, v.MonthlyLimit, actor.ID)
	}
	if err != nil {
		return AssistantSettings{}, err
	}
	_, err = audit.RecordTx(ctx, tx, audit.RecordInput{ActorType: audit.ActorSystemAdmin, ActorAdminID: &actor.ID, Action: "system.settings.assistant", ResourceType: "system_settings", Result: audit.ResultSuccess, Reason: reason, IP: actor.IP, UserAgent: actor.UserAgent, RequestID: actor.RequestID})
	if err != nil {
		return AssistantSettings{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return AssistantSettings{}, err
	}
	if clear {
		return AssistantSettings{MonthlyLimit: 100}, nil
	}
	v.Configured = true
	return v, nil
}
