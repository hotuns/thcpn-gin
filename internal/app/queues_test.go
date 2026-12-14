package app

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/task"
	"thcpn-gin/internal/testdb"
)

func TestQueueStatusAdministratorBoundary(t *testing.T) {
	pool := testdb.Open(t, 0)
	actor := testdb.Admin(t, pool)
	cfg := config.Default()
	cfg.Auth.JWTSecret = "isolated-user-test-key"
	cfg.Auth.AdminJWTSecret = "isolated-admin-test-key"
	m := miniredis.RunT(t)
	r := redis.NewClient(&redis.Options{Addr: m.Addr()})
	defer r.Close()
	router, err := NewRouter(Dependencies{Config: cfg, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), Postgres: pool, Redis: r})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		secret string
		want   int
	}{{"", 401}, {cfg.Auth.JWTSecret, 401}, {cfg.Auth.AdminJWTSecret, 200}} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/queues", nil)
		if tc.secret != "" {
			pair, err := auth.NewTokenManager(tc.secret, time.Hour).Generate(actor)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+pair.AccessToken)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Fatalf("expected %d got %d: %s", tc.want, w.Code, w.Body.String())
		}
		if tc.want == 200 {
			var snapshot task.QueueSnapshot
			if err := json.Unmarshal(w.Body.Bytes(), &snapshot); err != nil || len(snapshot.Queues) != 3 || w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal(w.Body.String(), err)
			}
		}
	}
}
