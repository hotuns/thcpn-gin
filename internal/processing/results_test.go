package processing

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/config"
	"thcpn-gin/internal/export"
	"thcpn-gin/internal/systemsettings"
	"thcpn-gin/internal/telemetry"
	"thcpn-gin/internal/testdb"
)

func TestProcessingResultPolicies(t *testing.T) {
	ctx := systemsettings.With(t.Context(), systemsettings.Values{"query_days": 2, "query_points": 17, "export_data_days": 3})
	end := time.Now().UTC()
	start := end.Add(-48 * time.Hour)
	limit, err := telemetry.ResultLimits(ctx, config.Default().QueryLimits, start, end, nil)
	if err != nil || limit != 17 {
		t.Fatal(limit, err)
	}
	if _, err = telemetry.ResultLimits(ctx, config.Default().QueryLimits, start.Add(-time.Second), end, nil); apperr.DetailsOf(err)["field"] != "query_days" {
		t.Fatal(err)
	}
	if _, err = telemetry.ResultLimits(ctx, config.Default().QueryLimits, start, end, map[string]int{"history_days": 1}); err == nil {
		t.Fatal("plan history bypass")
	}
	if export.ValidateDataRange(ctx, start, end, nil) != nil || export.ValidateDataRange(ctx, end.Add(-96*time.Hour), end, nil) == nil || export.ValidateDataRange(ctx, start, end, map[string]int{"export_days": 1}) == nil {
		t.Fatal("export limits ignored")
	}
}

func TestResultsOverOneHundredExecutions(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	owner, ws, id := uuid.New(), uuid.New(), uuid.New()
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run("INSERT INTO users(id,name,email) VALUES($1,'Owner','result@example.test')", owner)
	run("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)", ws, owner)
	run("INSERT INTO processing_processors(code,version,name,manifest_json) VALUES('test','1','Test','{}')")
	run("INSERT INTO processing_tasks(id,workspace_id,name,target_type,target_id,created_by) VALUES($1,$2,'Test','device',$3,$4)", id, ws, uuid.New(), owner)
	run("INSERT INTO processing_task_versions(task_id,version,processor_code,processor_version,processor_manifest_json,start_at,created_by) VALUES($1,1,'test','1','{}',now(),$2)", id, owner)
	start := time.Date(2026, 1, 1, 20, 0, 0, 0, time.UTC)
	run(`INSERT INTO processing_executions(id,task_id,task_version,input_key,status,observed_at,created_at)
 SELECT gen_random_uuid(),$1,1,i::text,'success',$2::timestamptz+i*interval '1 hour', now()+i*interval '1 hour' FROM generate_series(0,120) i`, id, start)
	run(`INSERT INTO processing_results(id,execution_id,output_code,kind,numeric_value)
 SELECT gen_random_uuid(),id,'ndvi','metric',input_key::int FROM processing_executions WHERE task_id=$1`, id)
	run(`INSERT INTO processing_results(id,execution_id,output_code,kind,numeric_value,observed_at)
 SELECT gen_random_uuid(),id,'extra','metric',42,$2 FROM processing_executions WHERE task_id=$1 AND input_key='120'`, id, start)
	svc := Service{db: db}
	recent, err := svc.ListExecutions(ctx, ws, id)
	if err != nil || len(recent) != 100 || recent[0].InputKey != "120" || len(recent[0].Results) != 2 {
		t.Fatalf("recent executions and outputs: %v, count %d", err, len(recent))
	}
	for _, execution := range recent[1:] {
		if len(execution.Results) != 1 || fmt.Sprint(*execution.Results[0].NumericValue) != execution.InputKey {
			t.Fatalf("incorrect output for %s", execution.InputKey)
		}
	}
	end := start.Add(time.Hour)
	items, err := svc.resultsInRange(ctx, ws, id, start, end, 2)
	if err != nil || len(items) != 3 || *items[0].Results[0].NumericValue != 0 {
		t.Fatalf("filtered results: %v %d", err, len(items))
	}
	if rows, err := svc.resultsInRange(ctx, uuid.New(), id, start, end, 2); err != nil || len(rows) != 0 {
		t.Fatal("workspace isolation", err)
	}
	if _, err = svc.resultsInRange(ctx, ws, id, start, end, 1); apperr.DetailsOf(err)["field"] != "query_points" {
		t.Fatal("point limit", err)
	}
	limited := systemsettings.With(ctx, systemsettings.Values{"export_points": 100})
	if _, err := svc.resultsInRange(limited, ws, id, start, start.Add(121*time.Hour), 0); err == nil {
		t.Fatal("export point limit ignored")
	}
	rows, err := svc.resultsInRange(ctx, ws, id, start, start.Add(121*time.Hour), 0)
	if err != nil || len(rows) != 121 {
		t.Fatal("download", len(rows), err)
	}
	data, err := resultWorkbook([]TaskOutput{{Code: "ndvi", Name: "植被指数"}}, rows)
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	sheet, err := z.Open("xl/worksheets/sheet1.xml")
	if err != nil {
		t.Fatal(err)
	}
	defer sheet.Close()
	xml, err := io.ReadAll(sheet)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"植被指数", "2026-01-02 04:00:00", "<v>0</v>", "<v>120</v>"} {
		if !strings.Contains(string(xml), s) {
			t.Fatal("missing", s)
		}
	}
}
