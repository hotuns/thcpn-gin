package assistant

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"thcpn-gin/internal/systemsettings"
	"time"
)

type call struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}
type message struct {
	Role      string `json:"role"`
	Content   string `json:"content"`
	ToolCalls []call `json:"tool_calls,omitempty"`
	ToolID    string `json:"tool_call_id,omitempty"`
}
type providerError string

func (e providerError) Error() string { return string(e) }

// Check the actual IP used for each connection, not just the hostname at save time.
func publicAddress(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
		return false
	}
	for _, block := range []string{"0.0.0.0/8", "100.64.0.0/10", "198.18.0.0/15", "192.0.0.0/24", "::/96", "64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32", "fec0::/10"} {
		if netip.MustParsePrefix(block).Contains(ip) {
			return false
		}
	}
	return true
}
func dialPublic(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	dialer := net.Dialer{Timeout: 5 * time.Second}
	for _, ip := range ips {
		if !publicAddress(ip) {
			continue
		}
		conn, e := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if e == nil {
			return conn, nil
		}
	}
	return nil, errors.New("model endpoint not reachable")
}
func modelClient() *http.Client {
	return &http.Client{Transport: &http.Transport{DialContext: dialPublic, TLSHandshakeTimeout: 6 * time.Second, IdleConnTimeout: 60 * time.Second, MaxConnsPerHost: 16}, Timeout: 32 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}
func complete(ctx context.Context, client *http.Client, config systemsettings.AssistantSettings, key string, messages []message, functions bool, m *meter) (message, error) {
	endpoint := config.Endpoint
	if !strings.HasSuffix(endpoint, "/chat/completions") {
		endpoint += "/chat/completions"
	}
	payload := map[string]any{"model": config.Model, "messages": messages, "max_tokens": 1400, "stream": false}
	if functions {
		payload["tools"] = tools
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return message{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return message{}, providerError("请联系管理员检查模型 API 地址")
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	m.Calls++
	m.Unmetered++
	res, err := client.Do(req)
	if err != nil {
		return message{}, providerError("无法连接模型或请求超时，请稍后重试")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		switch res.StatusCode {
		case 429:
			return message{}, providerError("模型繁忙或供应商额度不足，请稍后重试")
		case 401, 403:
			return message{}, providerError("模型身份验证失败，请联系管理员检查 API Key")
		case 400, 404, 422:
			return message{}, providerError("模型请求失败，请检查 API 地址、模型名称及工具调用支持")
		}
		return message{}, providerError("模型服务暂不可用，请稍后重试")
	}
	var out struct {
		Choices []struct {
			Message message `json:"message"`
		} `json:"choices"`
		Usage *struct {
			Input  *int64 `json:"prompt_tokens"`
			Output *int64 `json:"completion_tokens"`
		} `json:"usage"`
	}
	bad := providerError("模型未返回有效回答，请检查模型兼容性")
	if json.NewDecoder(io.LimitReader(res.Body, 512<<10)).Decode(&out) != nil {
		return message{}, bad
	}
	if u := out.Usage; u != nil && u.Input != nil && u.Output != nil && *u.Input >= 0 && *u.Output >= 0 && *u.Input < 1e9 && *u.Output < 1e9 {
		m.Input += *u.Input
		m.Output += *u.Output
		m.Unmetered--
	}
	if len(out.Choices) == 0 {
		return message{}, bad
	}
	msg := out.Choices[0].Message
	if msg.Role != "assistant" || len(msg.ToolCalls) > 8 || len(msg.Content) > 16000 || (len(msg.ToolCalls) == 0 && strings.TrimSpace(msg.Content) == "") {
		return message{}, bad
	}
	for _, c := range msg.ToolCalls {
		if c.ID == "" || c.Type != "function" || len(c.Function.Arguments) > 8192 {
			return message{}, bad
		}
	}
	return msg, nil
}
