package lorawanv2

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestRetryHistoryPageOnly(t *testing.T) {
	for _, tc := range []struct {
		name          string
		status, want  int
		write, cancel bool
	}{
		{"recover", 503, 2, false, false}, {"bounded", 429, 3, false, false}, {"credentials", 401, 1, false, false}, {"permission", 403, 1, false, false}, {"bad request", 400, 1, false, false}, {"write", 503, 1, true, false}, {"canceled", 503, 1, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n := calls.Add(1)
				if tc.cancel {
					cancel()
				}
				if tc.name == "recover" && n == 2 {
					w.Write([]byte(`{"success":true,"payload":{"ok":true}}`))
					return
				}
				http.Error(w, "sensitive upstream body", tc.status)
			}))
			defer server.Close()
			base, _ := url.Parse(server.URL)
			c := LoraWANV2Client{BaseURL: base, Client: server.Client(), username: "test", password: "secret"}
			var err error
			if tc.write {
				_, err = c.Request(ctx, "POST", "/device", nil, nil)
			} else {
				_, err = c.readHistoryPage(ctx, "/device/G/infos", nil, loraWANV2TelemetryConfig{GatewaySN: "G"})
			}
			if int(calls.Load()) != tc.want || (err == nil) != (tc.name == "recover") {
				t.Fatalf("calls=%d err=%v", calls.Load(), err)
			}
			if tc.cancel && !errors.Is(err, context.Canceled) {
				t.Fatal(err)
			}
			if err != nil && strings.Contains(err.Error(), "sensitive") {
				t.Fatal("leaked response body")
			}
		})
	}
}

func TestCancelDuringBackoff(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(503)
		time.AfterFunc(30*time.Millisecond, cancel)
	}))
	defer server.Close()
	base, _ := url.Parse(server.URL)
	c := LoraWANV2Client{BaseURL: base, Client: server.Client()}
	_, err := c.readHistoryPage(ctx, "/device/G/infos", nil, loraWANV2TelemetryConfig{GatewaySN: "G"})
	if !errors.Is(err, context.Canceled) || calls.Load() != 1 {
		t.Fatalf("calls=%d err=%v", calls.Load(), err)
	}
}
