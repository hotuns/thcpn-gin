package lorawanv2

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"syscall"
	"time"

	"thcpn-gin/internal/apperr"
)

type upstreamStatus int

func (s upstreamStatus) Error() string {
	return fmt.Sprintf("LoRaWAN V2 HTTP %d %s", s, http.StatusText(int(s)))
}

func statusError(code int) error {
	s := upstreamStatus(code)
	return apperr.Wrap(apperr.KindDataSource, s.Error(), s)
}

func temporaryRead(err error) bool {
	var code upstreamStatus
	if errors.As(err, &code) {
		switch code {
		case 408, 429, 500, 502, 503, 504:
			return true
		}
		return false
	}
	var network net.Error
	return errors.As(err, &network) && network.Timeout() || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.ECONNREFUSED)
}

// Only retry one idempotent history page, before handing records to the caller.
func (c *LoraWANV2Client) readHistoryPage(ctx context.Context, path string, q url.Values, cfg loraWANV2TelemetryConfig) (json.RawMessage, error) {
	for attempt := 1; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		data, err := c.Request(ctx, http.MethodGet, path, q, nil)
		if err == nil {
			return data, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var code upstreamStatus
		if !errors.As(err, &code) && errors.Is(err, errLoRaWANV2GatewayNotFound) {
			code = http.StatusNotFound
		}
		retry := attempt < 3 && temporaryRead(err)
		node := "gateway"
		if cfg.NodeIndex != nil {
			node = strconv.Itoa(*cfg.NodeIndex)
		}
		reason := SafeHistoryReason(apperr.MessageOf(err))
		if code != 0 {
			reason = code.Error()
		}
		slog.WarnContext(ctx, "LoRaWAN V2 history page failed", "gateway", cfg.GatewaySN, "node", node, "page", q.Get("page"), "start_at", q.Get("start_at"), "end_at", q.Get("end_at"), "status", int(code), "attempt", attempt, "retry", retry, "reason", reason)
		if !retry {
			return nil, apperr.New(apperr.KindDataSource, reason)
		}
		delay := time.Duration(200<<(attempt-1))*time.Millisecond + time.Duration(rand.IntN(100))*time.Millisecond
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
		}
	}
}

// Batch errors are strings. Only expose known diagnostics, never upstream bodies or URLs.
func SafeHistoryReason(message string) string {
	var code int
	if _, err := fmt.Sscanf(message, "LoRaWAN V2 HTTP %d", &code); err == nil && code >= 100 && code <= 599 {
		return upstreamStatus(code).Error()
	}
	switch message {
	case "lorawan_v2 response is too large", "LoRaWAN V2 响应超过大小限制":
		return "LoRaWAN V2 响应超过大小限制"
	case "invalid lorawan_v2 adapter_config", "invalid lorawan_v2 node_index":
		return "LoRaWAN V2 指标绑定配置无效"
	case "request lorawan_v2", "read lorawan_v2 response", "LoRaWAN V2 网络请求失败":
		return "LoRaWAN V2 网络请求失败"
	case "lorawan_v2 pagination did not advance", "lorawan_v2 returned an unexpected page":
		return "LoRaWAN V2 返回分页异常"
	case "lorawan_v2 record has an invalid timestamp":
		return "LoRaWAN V2 记录时间无效"
	default:
		return "LoRaWAN V2 数据读取失败"
	}
}
