package processing

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/auth"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/datasource"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/media"
	"thcpn-gin/internal/objectstore"
	"thcpn-gin/internal/permission"
	"thcpn-gin/internal/testdb"
)

func TestPreviewChecks(t *testing.T) {
	red, nir := uuid.New(), uuid.New()
	in := CreateInput{ActorID: uuid.New(), WorkspaceID: uuid.New(), Config: json.RawMessage(`{"roi":1}`),
		Inputs: []TaskInput{{SlotCode: "red", SourceType: "data_stream", SourceID: &red}, {SlotCode: "nir", SourceType: "data_stream", SourceID: &nir}}}
	now := time.Now()
	samples := map[string]sampleRef{"red": {"r", now}, "nir": {"n", now.Add(120 * time.Second)}}
	if err := validateSamples(in, samples); err != nil {
		t.Fatal(err)
	}
	h := Handler{previewSecret: []byte("test")}
	token := h.previewToken(in, samples, now.Unix()+60)
	if !h.verifyPreview(in, samples, token) || h.verifyPreview(in, samples, h.previewToken(in, samples, now.Unix()-1)) {
		t.Fatal("preview expiration")
	}
	other := in
	other.ActorID = uuid.New()
	if h.verifyPreview(other, samples, token) {
		t.Fatal("accepted different actor")
	}
	other = in
	other.Config = json.RawMessage(`{"roi":2}`)
	if h.verifyPreview(other, samples, token) {
		t.Fatal("accepted changed area")
	}
	samples["nir"] = sampleRef{"n", now.Add(121 * time.Second)}
	if validateSamples(in, samples) == nil || h.verifyPreview(in, samples, token) {
		t.Fatal("accepted mismatched pair")
	}
	samples["nir"] = sampleRef{"n", now}
	in.Inputs[1].SourceID = &red
	if validateSamples(in, samples) == nil {
		t.Fatal("accepted identical sources")
	}
	manifest := json.RawMessage(`{"inputs":[{"code":"red","ui":{"calibration_board":{"required":true}}}]}`)
	in.Inputs[0].Config = json.RawMessage(`{"calibration_board":{"x":0,"y":0,"width":0.99,"height":0.99}}`)
	var contract interactionContract
	if err := json.Unmarshal(manifest, &contract); err != nil {
		t.Fatal(err)
	}
	if contract.validate(nil, in.Inputs[:1]) == nil {
		t.Fatal("accepted full frame panel")
	}
}

type previewImages struct{ at time.Time }

func (p previewImages) QueryMedia(context.Context, platform.DataSource, platform.MediaQuery) (platform.MediaResult, error) {
	return platform.MediaResult{Total: 1, Items: []platform.MediaRecord{{ID: "photo", CapturedAt: p.at, MediaType: "image", ObjectKey: "raw/test.jpg"}}}, nil
}

type scanRecorder struct {
	previewImages
	windows []platform.MediaQuery
}

func (r *scanRecorder) QueryMedia(ctx context.Context, source platform.DataSource, q platform.MediaQuery) (platform.MediaResult, error) {
	r.windows = append(r.windows, q)
	return r.previewImages.QueryMedia(ctx, source, q)
}

func TestPreviewThenCreate(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	user, ws, device, stream, source, admin := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), testdb.Admin(t, db)
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run(`INSERT INTO users(id,name,username,is_demo) VALUES($1,'Demo','preview-demo',true)`, user)
	run(`INSERT INTO workspaces(id,type,name,owner_user_id,is_demo_workspace) VALUES($1,'personal','Demo',$2,true)`, ws, user)
	run(`INSERT INTO devices(id,name,device_type) VALUES($1,'Station','standalone')`, device)
	run(`INSERT INTO demo_showcase_devices(user_id,workspace_id,device_id,added_by) VALUES($1,$2,$3,$4)`, user, ws, device, admin)
	run(`INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,'image','Image','image',$3,'system_admin')`, stream, device, admin)
	run("INSERT INTO image_stream_settings(stream_id,image_type) VALUES($1,'rgb')", stream)
	run(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'Source','mysql','thcpn','env:UNUSED',$2)`, source, admin)
	run(`INSERT INTO data_stream_bindings(data_stream_id,data_source_id,payload_type,adapter_code,created_by,created_by_type) VALUES($1,$2,'json','thcpn_legacy_mysql',$3,'system_admin')`, stream, source, admin)
	now := time.Now().UTC().Truncate(time.Second)
	signer := objectstore.NewSigner(config.ObjectStoreConfig{Provider: "file", Bucket: "test", PublicURLPrefix: "https://iot-datas.oss-cn-beijing.aliyuncs.com"}, "test")
	m := media.NewService(db, datasource.NewService(db), previewImages{now}, signer, config.Default().QueryLimits)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/executions/bad" {
			w.Write([]byte(`{"status":"failed","error_code":"invalid_photo","error":"图片无效：严重过曝"}`))
			return
		}
		if r.URL.Path == "/v1/executions/good" {
			w.Write([]byte(`{"status":"success","outputs":[{"kind":"metric","code":"vegetation_cover","value":10}]}`))
			return
		}
		var req ExecuteRequest
		if json.NewDecoder(r.Body).Decode(&req) != nil || strings.Contains(string(req.Inputs), "x-oss-process") || !strings.Contains(string(req.Inputs), "/raw/test.jpg") {
			t.Error("expected original photo", r.URL.Path, string(req.Inputs))
		}
		if r.URL.Path == "/v1/executions" {
			if strings.Contains(string(req.Inputs), now.Format(time.RFC3339)) {
				w.Write([]byte(`{"status":"queued","execution_id":"bad"}`))
			} else {
				w.Write([]byte(`{"status":"queued","execution_id":"good"}`))
			}
			return
		}
		w.Write([]byte(`{"status":"success","outputs":[{"kind":"metric","code":"vegetation_cover","value":10}]}`))
	}))
	defer server.Close()
	svc := NewService(db, NewClient(server.URL), signer)
	h := NewHandler(svc, permission.NewChecker(sqlc.New(db)), nil)
	h.ConfigurePreview(m, "test")
	manifest := json.RawMessage(`{"inputs":[{"code":"image","kind":"media"}],"ui":{"analysis_roi":{"required":true}}}`)
	run("INSERT INTO processing_processors(code,version,name,manifest_json) VALUES('vegetation_cover','1','cover',$1)", manifest)
	if err := svc.ensureDefaultPlan(ctx, ProcessorManifest{Code: "vegetation_cover", Version: "1", Name: "cover", Raw: manifest}); err != nil {
		t.Fatal(err)
	}
	plans, err := svc.ListPlans(ctx, true)
	if err != nil || len(plans) != 1 {
		t.Fatal(err)
	}
	req := createFromPlanRequest{Name: "Test", PlanID: plans[0].ID, TargetType: "device", TargetID: device,
		Inputs:      []TaskInput{{SlotCode: "image", SourceType: "data_stream", SourceID: &stream, Config: json.RawMessage("{}")}},
		Interaction: json.RawMessage(`{"roi":{"x":0,"y":0,"width":1,"height":1}}`),
		Samples:     map[string]sampleRef{"image": {"photo", now}}}
	post := func(preview bool, want int) string {
		t.Helper()
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		data, _ := json.Marshal(req)
		c.Request = httptest.NewRequest("POST", "/", strings.NewReader(string(data)))
		c.Params = gin.Params{{Key: "workspace_id", Value: ws.String()}}
		auth.SetActorContext(c, auth.Actor{UserID: user, IsDemo: true})
		h.handlePlan(c, preview)
		if rec.Code != want {
			t.Fatalf("expected %d, got %d %s", want, rec.Code, rec.Body.String())
		}
		return rec.Body.String()
	}
	post(false, 400)
	req.Samples["image"] = sampleRef{"wrong", now}
	post(true, 400)
	req.Samples["image"] = sampleRef{"photo", now}
	var result struct {
		Token string `json:"preview_token"`
	}
	if err := json.Unmarshal([]byte(post(true, 200)), &result); err != nil || result.Token == "" {
		t.Fatal(err)
	}
	if tasks, err := svc.ListTasks(ctx, ws); err != nil || len(tasks) != 0 {
		t.Fatal("preview wrote a task", err)
	}
	req.PreviewToken = result.Token
	run("UPDATE image_stream_settings SET image_type='nir' WHERE stream_id=$1", stream)
	post(true, 400)
	post(false, 400)
	run("UPDATE image_stream_settings SET image_type='rgb' WHERE stream_id=$1", stream)
	var created Task
	if err := json.Unmarshal([]byte(post(false, 201)), &created); err != nil {
		t.Fatal(err)
	}
	frame, err := resolveSample(ctx, m.List, stream, req.Samples["image"])
	if err != nil {
		t.Fatal(err)
	}
	second := frame
	second.ID = "second"
	second.CapturedAt = now.Add(time.Second)
	worker := NewEngine(db, svc.client, m, nil)
	run("UPDATE image_stream_settings SET image_type='nir' WHERE stream_id=$1", stream)
	if n, err := worker.ProcessAvailable(ctx, 5); err != nil || n != 0 {
		t.Fatalf("changed band reached processor: %v %v", n, err)
	}
	if blocked, err := svc.GetTask(ctx, ws, created.ID); err != nil || blocked.InputIssue == "" {
		t.Fatalf("missing mismatch feedback: %v", err)
	}
	run("UPDATE image_stream_settings SET image_type='rgb' WHERE stream_id=$1", stream)
	run("UPDATE processing_task_versions SET start_at=now()+interval '1 day' WHERE task_id=$1", created.ID)
	if _, err := worker.ProcessAvailable(ctx, 5); err != nil {
		t.Fatal(err)
	}
	if unblocked, err := svc.GetTask(ctx, ws, created.ID); err != nil || unblocked.InputIssue != "" {
		t.Fatalf("old mismatch not cleared: %v", err)
	}

	candidate := executionCandidate{TaskID: created.ID, TaskVersion: 1, ProcessorCode: "vegetation_cover", ProcessorVersion: "1", Config: created.Config}
	count, err := worker.processImages(ctx, candidate, req.Inputs, map[string][]media.Item{"image": {frame, second}}, 0, 2)
	if err != nil || count != 2 {
		t.Fatalf("expected both frames: %d %v", count, err)
	}
	history, err := svc.ListExecutions(ctx, ws, created.ID)
	if err != nil || len(history) != 2 {
		t.Fatal("history", err)
	}
	for _, item := range history {
		if !strings.Contains(string(item.Inputs), "x-oss-process") {
			t.Fatal("history should contain only display URLs")
		}
		if item.InputKey == "image:photo" {
			if item.Status != "failed" || len(item.Results) != 0 || !strings.Contains(item.ErrorMessage, "过曝") {
				t.Fatal("invalid frame", item)
			}
		} else if item.Status != "success" || len(item.Results) != 1 {
			t.Fatal("valid frame", item)
		}
	}
	t.Run("incremental scan and bounded backfill", func(t *testing.T) {
		start := now.Add(-65 * 24 * time.Hour)
		run("UPDATE processing_task_versions SET start_at=$2 WHERE task_id=$1", created.ID, start)
		recorder := &scanRecorder{previewImages: previewImages{now}}
		worker.media = media.NewService(db, datasource.NewService(db), recorder, signer, config.Default().QueryLimits)
		for range 4 {
			if n, err := worker.ProcessAvailable(ctx, 20); err != nil || n != 0 {
				t.Fatal("existing inputs should not run again", n, err)
			}
		}
		if len(recorder.windows) != 4 {
			t.Fatalf("expected one live and three history windows, got %d", len(recorder.windows))
		}
		if live := recorder.windows[0]; live.Start.Before(now.Add(-liveOverlap)) || live.End.Before(now) {
			t.Fatalf("live window %v to %v", live.Start, live.End)
		}
		for i, q := range recorder.windows[1:] {
			if !q.Start.Equal(start.Add(time.Duration(i)*30*24*time.Hour)) || q.End.Sub(q.Start) > 30*24*time.Hour {
				t.Fatal("history did not advance", q.Start, q.End)
			}
		}
	})

}
