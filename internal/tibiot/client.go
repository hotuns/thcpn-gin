// Package tibiot implements the read-only SIM usage endpoints.
package tibiot

import (
	"bytes"
	"context"
	"crypto/md5" // TiBiot requires double MD5 for its request signature.
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

var Beijing = time.FixedZone("UTC+8", 8*3600)

type Credentials func(context.Context) (username, digest string, err error)

var ErrNotConfigured = errors.New("请先在系统设置的物联卡页面配置 TiBiot 账号和密码")

type Client struct {
	load  Credentials
	http  *http.Client
	mu    sync.Mutex
	calls []time.Time
}

func New(load Credentials) *Client {
	return &Client{load: load, http: &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (c *Client) Ready() bool               { return c != nil && c.load != nil }
func PasswordDigest(password string) string { return fmt.Sprintf("%x", md5.Sum([]byte(password))) }
func sign(first, key string) string {
	return fmt.Sprintf("%x", md5.Sum([]byte(first+key)))
}
func (c *Client) allow(now time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	for len(c.calls) > 0 && now.Sub(c.calls[0]) >= time.Minute {
		c.calls = c.calls[1:]
	}
	if len(c.calls) >= 100 {
		return false
	}
	c.calls = append(c.calls, now)
	return true
}

type Card struct {
	Status   string `json:"cardStatus"`
	Operator string `json:"operator"`
	Type     string `json:"cardType"`
	Package  string `json:"packageName"`
	Total    string `json:"totalFlow"`
	Used     string `json:"cardFlow"`
	Expires  string `json:"packageTime"`
}
type Usage struct {
	Month      string      `json:"years,omitempty"`
	Flow       string      `json:"cardFlow"`
	SyncTime   string      `json:"syncTime,omitempty"`
	SyncStatus json.Number `json:"syncStatus,omitempty"`
}
type Result struct {
	Card    *Card   `json:"card,omitempty"`
	Current string  `json:"current,omitempty"`
	History []Usage `json:"history,omitempty"`
	Day     *Usage  `json:"day,omitempty"`
	Warning string  `json:"warning,omitempty"`
}

func (c *Client) Query(ctx context.Context, iccid, view, date string) (Result, error) {
	var r Result
	if !c.Ready() {
		return r, ErrNotConfigured
	}
	user, digest, err := c.load(ctx)
	if err != nil {
		return r, err
	}
	if user == "" || digest == "" {
		return r, ErrNotConfigured
	}
	switch view {
	case "overview":
		if err := c.post(ctx, user, digest, "queryCardInfo", iccid, "", &r.Card); err != nil {
			return r, err
		}
		if r.Card == nil || *r.Card == (Card{}) {
			return r, errors.New("未查到物联卡详情")
		}
		if err := c.post(ctx, user, digest, "simDataMargin", iccid, "", &r.Current); err != nil {
			r.Warning = "本月实时用量查询失败，" + err.Error()
		}
	case "history":
		if err := c.post(ctx, user, digest, "queryCardMonthData", iccid, "", &r.History); err != nil {
			return r, err
		}
	case "day":
		if date == "" {
			return r, errors.New("请选择查询日期")
		}
		if err := c.post(ctx, user, digest, "newIotData", iccid, date, &r.Day); err != nil {
			return r, err
		}
	default:
		return r, errors.New("无效的查询类型")
	}
	return r, nil
}

func (c *Client) post(ctx context.Context, user, digest, method, iccid, date string, out any) error {
	now := time.Now().In(Beijing)
	if !c.allow(now) {
		return errors.New("查询过于频繁，请一分钟后重试")
	}
	key := now.Format("20060102150405")
	params := map[string]string{"userName": user, "passWord": sign(digest, key), "tKey": key, "iccid": iccid, "flowUnit": "MB"}
	if date != "" {
		params["queryTime"] = date
	}
	body, err := json.Marshal(params)
	if err != nil {
		return errors.New("物联卡请求格式错误")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.tibiot.com/api/v1/card/"+method, bytes.NewReader(body))
	if err != nil {
		return errors.New("物联卡接口地址无效")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return errors.New("物联卡服务连接失败，请稍后重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("物联卡服务异常（HTTP %d）", resp.StatusCode)
	}
	var envelope struct {
		Status *int            `json:"status"`
		Data   json.RawMessage `json:"data"`
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil || json.Unmarshal(raw, &envelope) != nil || envelope.Status == nil {
		return errors.New("物联卡响应格式异常")
	}
	switch *envelope.Status {
	case 0:
		if len(envelope.Data) == 0 || json.Unmarshal(envelope.Data, out) != nil {
			return errors.New("物联卡用量格式异常")
		}
		return nil
	case 10035:
		return errors.New("当前账号下查不到该物联卡，请核对 ICCID")
	case 10101:
		return errors.New("该物联卡已销户")
	case 10049:
		return errors.New("运营商查询过于频繁，请稍后重试")
	case 10001:
		return errors.New("请检查物联卡服务账号")
	default:
		return fmt.Errorf("物联卡服务拒绝查询（错误码 %d）", *envelope.Status)
	}
}
