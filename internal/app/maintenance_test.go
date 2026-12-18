package app

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/testdb"
)

func TestAdminMaintenanceRecords(t *testing.T) {
	pool := testdb.Open(t, 76)
	admin := testdb.Admin(t, pool)
	device, other := uuid.New(), uuid.New()
	if _, err := pool.Exec(t.Context(), "INSERT INTO devices(id,name,device_type) VALUES ($1,'A','standalone'),($2,'B','standalone')", device, other); err != nil {
		t.Fatal(err)
	}
	// The same devices must still be usable after rollback and re-upgrade.
	testdb.Apply(t, pool, "../../migrations/000076_device_maintenance.down.sql")
	testdb.ApplyAfter(t, pool, 75)
	cfg := config.Default()
	cfg.Auth.JWTSecret = "maintenance-user-test-key"
	cfg.Auth.AdminJWTSecret = "maintenance-admin-test-key"
	cfg.ObjectStore = config.ObjectStoreConfig{Provider: "file", Bucket: "test", LocalPath: t.TempDir()}
	r := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	defer r.Close()
	router, err := NewRouter(Dependencies{Config: cfg, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), Postgres: pool, Redis: r})
	if err != nil {
		t.Fatal(err)
	}
	pair, err := auth.NewTokenManager(cfg.Auth.AdminJWTSecret, time.Hour).Generate(admin)
	if err != nil {
		t.Fatal(err)
	}
	call := func(req *http.Request, token string, want int) *httptest.ResponseRecorder {
		t.Helper()
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d: %s", req.Method, req.URL, w.Code, want, w.Body.String())
		}
		return w
	}
	path := "/api/v1/admin/devices/" + device.String() + "/maintenance-records"
	var fields map[string]string
	create := func(at, content string, pictures ...[]byte) *http.Request {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		for key, value := range fields {
			if err := form.WriteField(key, value); err != nil {
				t.Fatal(err)
			}
		}
		if err := form.WriteField("maintained_at", at); err != nil {
			t.Fatal(err)
		}
		if err := form.WriteField("content", content); err != nil {
			t.Fatal(err)
		}
		for _, picture := range pictures {
			part, err := form.CreateFormFile("images", "现场.png")
			if err != nil {
				t.Fatal(err)
			}
			if _, err = part.Write(picture); err != nil {
				t.Fatal(err)
			}
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("POST", path, &body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		return req
	}
	const visit = "2025-10-12T14:30:00+08:00"
	call(create(visit, "  更换电池，恢复上报  "), pair.AccessToken, 201)
	call(create("2025-09-01T08:30:00+08:00", "清理积尘"), pair.AccessToken, 201)
	w := call(httptest.NewRequest("GET", path+"?page_size=1", nil), pair.AccessToken, 200)
	var page struct {
		Total int
		Items []struct {
			Content      string
			MaintainedAt time.Time `json:"maintained_at"`
			RecorderName string    `json:"recorder_name"`
			RecordedBy   uuid.UUID `json:"recorded_by"`
			DeviceID     uuid.UUID `json:"device_id"`
		}
	}
	if err = json.Unmarshal(w.Body.Bytes(), &page); err != nil || page.Total != 2 || len(page.Items) != 1 {
		t.Fatalf("%v %s", err, w.Body.String())
	}
	item := page.Items[0]
	if item.Content != "更换电池，恢复上报" || item.RecordedBy != admin || item.RecorderName != "Test admin" || item.DeviceID != device || item.MaintainedAt.UTC().Format(time.RFC3339) != "2025-10-12T06:30:00Z" {
		t.Fatal(w.Body.String())
	}
	picture := func(width int) []byte {
		var b bytes.Buffer
		if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, width, 2))); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	photos := [][]byte{picture(1), picture(3)}
	w = call(create(visit, "检修前后", photos...), pair.AccessToken, 201)
	var saved struct {
		ID    string
		Count int `json:"image_count"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &saved); err != nil || saved.Count != 2 || saved.ID == "" {
		t.Fatal(w.Body.String(), err)
	}
	photoPath := path + "/" + saved.ID + "/images/"
	for i, photo := range photos {
		w = call(httptest.NewRequest("GET", photoPath+strconv.Itoa(i+1), nil), pair.AccessToken, 200)
		if w.Header().Get("Content-Type") != "image/png" || !bytes.Equal(photo, w.Body.Bytes()) {
			t.Fatalf("wrong photo %d", i+1)
		}
	}
	call(httptest.NewRequest("GET", photoPath+"3", nil), pair.AccessToken, 404)
	call(httptest.NewRequest("GET", strings.Replace(photoPath, device.String(), other.String(), 1)+"1", nil), pair.AccessToken, 404)
	user, err := auth.NewTokenManager(cfg.Auth.JWTSecret, time.Hour).Generate(admin)
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{"", user.AccessToken} {
		call(httptest.NewRequest("GET", path, nil), token, 401)
		call(create(visit, "不应写入"), token, 401)
		call(httptest.NewRequest("GET", photoPath+"1", nil), token, 401)
	}
	call(create(visit, " "), pair.AccessToken, 400)
	call(create(visit, strings.Repeat("字", 4001)), pair.AccessToken, 400)
	call(create(time.Now().Add(time.Hour).Format(time.RFC3339), "未来时间"), pair.AccessToken, 400)
	call(create(visit, "第二张不是照片", photos[0], []byte("invalid")), pair.AccessToken, 400)
	call(create(visit, "照片过多", make([][]byte, 10)...), pair.AccessToken, 400)
	call(httptest.NewRequest("GET", path+"?page_size=51", nil), pair.AccessToken, 400)
	w = call(httptest.NewRequest("GET", path, nil), pair.AccessToken, 200)
	if err = json.Unmarshal(w.Body.Bytes(), &page); err != nil || page.Total != 3 || strings.Contains(w.Body.String(), "image_keys") {
		t.Fatalf("failed upload changed history or leaked storage keys: %s", w.Body.String())
	}
	w = call(httptest.NewRequest("GET", strings.Replace(path, device.String(), other.String(), 1), nil), pair.AccessToken, 200)
	if err = json.Unmarshal(w.Body.Bytes(), &page); err != nil || page.Total != 0 || len(page.Items) != 0 {
		t.Fatalf("records leaked to another device: %s", w.Body.String())
	}
	w = call(httptest.NewRequest("GET", "/api/v1/admin/devices/"+device.String()+"/deletion", nil), pair.AccessToken, 200)
	if !strings.Contains(w.Body.String(), "设备有现场维护记录") {
		t.Fatalf("maintenance not counted in deletion preflight: %s", w.Body.String())
	}
	// Use the actual admin routes for the visit, follow-up, operations gate and history.
	devicePath := strings.TrimSuffix(path, "/maintenance-records")
	inspectionPath := "/api/v1/admin/device-inspection/events?status=verifying"
	for _, url := range []string{devicePath + "/history", inspectionPath} {
		call(httptest.NewRequest("GET", url, nil), user.AccessToken, 401)
	}
	postJSON := func(method, url, body string, want int) {
		t.Helper()
		r := httptest.NewRequest(method, url, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		call(r, pair.AccessToken, want)
	}
	postJSON("PATCH", devicePath+"/lifecycle", `{"lifecycle_status":"online"}`, 200)
	incident := uuid.New()
	_, err = pool.Exec(t.Context(), `WITH src AS (
		INSERT INTO data_sources(name,type,source_family,dsn_secret_ref,created_by)
		VALUES('test-visit','mysql','thcpn','env:NOT_USED',$1) RETURNING id
	), ref AS (INSERT INTO device_source_refs(device_id,data_source_id,adapter_code,external_key)
		SELECT $2,id,'thcpn_legacy_mysql','101' FROM src)
	INSERT INTO device_inspection_events(id,device_id,event_key,kind,metric,detail,started_at,last_seen_at)
	VALUES ($3,$2,'late:0','late','采集数据','停报',now()-interval '2 days',now()-interval '1 hour')`, admin, device, incident)
	if err != nil {
		t.Fatal(err)
	}
	fields = map[string]string{"kind": "repair", "outcome": "handled", "event_ids": incident.String()}
	when := time.Now().UTC().Format(time.RFC3339)
	wrong := create(when, "错误的设备")
	wrong.URL.Path = strings.Replace(path, device.String(), other.String(), 1)
	call(wrong, pair.AccessToken, 409)
	call(create(when, "修复电源"), pair.AccessToken, 201)
	fields = nil
	w = call(httptest.NewRequest("GET", inspectionPath, nil), pair.AccessToken, 200)
	if !strings.Contains(w.Body.String(), incident.String()) {
		t.Fatal(w.Body.String())
	}
	postJSON("PATCH", devicePath, `{"status":"disabled","status_reason":"送修"}`, 200)
	postJSON("POST", devicePath+"/config", `{}`, 409)
	w = call(httptest.NewRequest("GET", devicePath+"/history", nil), pair.AccessToken, 200)
	for _, expected := range []string{"修复电源", "已处理，待验证", "送修", "检修前后"} {
		if !strings.Contains(w.Body.String(), expected) {
			t.Fatalf("history missing %s: %s", expected, w.Body)
		}
	}
	call(httptest.NewRequest("GET", photoPath+"1", nil), pair.AccessToken, 200)
	// The device row still exists while waiting for platform cleanup after source deletion.
	_, err = pool.Exec(t.Context(), `WITH source AS (
		INSERT INTO data_sources(name,type,source_family,dsn_secret_ref,created_by)
		VALUES('test','http_api','lorawan_v2','env:UNUSED',$1) RETURNING id
	) INSERT INTO source_operations(data_source_id,kind,status,request,actor_id)
	SELECT id,'device_delete','partial',jsonb_build_object('asset',$2::text),$1 FROM source`, admin, other.String())
	if err != nil {
		t.Fatal(err)
	}
	req := create(visit, "待清理的设备不可写入")
	req.URL.Path = strings.Replace(path, device.String(), other.String(), 1)
	call(req, pair.AccessToken, 409)
}
