package systemsettings

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/tibiot"
)

type SIMSettings struct {
	Username   string `json:"username"`
	Configured bool   `json:"configured"`
}

// Use a dedicated subkey of the existing server secret. Never put credentials in
// the public policy snapshot, general settings history or audit payloads.
func credentialCipher(secret, purpose string) cipher.AEAD {
	if secret == "" {
		return nil
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("ieswatch/system-settings/" + purpose + "/v1"))
	block, err := aes.NewCipher(mac.Sum(nil))
	if err != nil {
		return nil
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil
	}
	return aead
}
func (s *Service) SIMSettings(ctx context.Context) (SIMSettings, error) {
	var info SIMSettings
	err := s.db.QueryRow(ctx, `SELECT COALESCE(tibiot_username,''),tibiot_secret IS NOT NULL FROM system_settings WHERE singleton`).Scan(&info.Username, &info.Configured)
	if errors.Is(err, pgx.ErrNoRows) {
		return SIMSettings{}, nil
	}
	return info, err
}
func (s *Service) SIMCredentials(ctx context.Context) (string, string, error) {
	var user string
	var sealed []byte
	err := s.db.QueryRow(ctx, `SELECT tibiot_username,tibiot_secret FROM system_settings WHERE singleton AND tibiot_secret IS NOT NULL`).Scan(&user, &sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil
	}
	if err != nil || s.simCipher == nil {
		return "", "", errors.New("无法读取物联卡设置")
	}
	digest, err := s.simCipher.Open(nil, nil, sealed, []byte(user))
	if err != nil {
		return "", "", errors.New("物联卡凭据解密失败，请在系统设置中重新保存")
	}
	return user, string(digest), nil
}
func (s *Service) SaveSIM(ctx context.Context, user, password string, clear bool, actor Actor) (SIMSettings, error) {
	if actor.ID == uuid.Nil {
		return SIMSettings{}, apperr.New(apperr.KindUnauthorized, "administrator required")
	}
	user = strings.TrimSpace(user)
	var sealed []byte
	reason := "清除物联卡接口凭据"
	if !clear {
		if user == "" || len([]rune(user)) > 128 || strings.TrimSpace(password) == "" || len([]rune(password)) > 512 {
			return SIMSettings{}, apperr.New(apperr.KindInvalidArgument, "请填写有效的物联卡接口账号和密码")
		}
		if s.simCipher == nil {
			return SIMSettings{}, apperr.New(apperr.KindInternal, "credential encryption unavailable")
		}
		sealed = s.simCipher.Seal(nil, nil, []byte(tibiot.PasswordDigest(password)), []byte(user))
		reason = "更新物联卡接口凭据"
	} else {
		user = ""
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return SIMSettings{}, err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `INSERT INTO system_settings(singleton,tibiot_username,tibiot_secret,version,updated_by)
 VALUES(true,NULLIF($1,''),$2,1,$3)
 ON CONFLICT(singleton) DO UPDATE SET tibiot_username=excluded.tibiot_username,tibiot_secret=excluded.tibiot_secret,
 version=system_settings.version+1,updated_at=now(),updated_by=excluded.updated_by`, user, sealed, actor.ID)
	if err != nil {
		return SIMSettings{}, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO audit_logs(actor_type,actor_admin_id,action,resource_type,result,reason,ip,user_agent,request_id)
 VALUES('system_admin',$1,'system.settings.tibiot','system_settings','success',$2,NULLIF($3,''),NULLIF($4,''),NULLIF($5,''))`, actor.ID, reason, actor.IP, actor.UserAgent, actor.RequestID)
	if err != nil {
		return SIMSettings{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return SIMSettings{}, err
	}
	return SIMSettings{Username: user, Configured: !clear}, nil
}
