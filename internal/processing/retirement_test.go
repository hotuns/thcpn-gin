package processing

import (
	"testing"

	"github.com/google/uuid"
	"thcpn-gin/internal/testdb"
)

func TestRetireImageSummaryPreservesHistory(t *testing.T) {
	db := testdb.Open(t, 70)
	ctx := t.Context()
	svc := Service{db: db}
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner, ws, task := uuid.New(), uuid.New(), uuid.New()
	run("INSERT INTO users(id,name,email) VALUES($1,'Owner','retirement@example.test')", owner)
	run("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)", ws, owner)
	for _, code := range []string{"image_summary", "ndvi", "vegetation_cover"} {
		run("INSERT INTO processing_processors(code,version,name,manifest_json) VALUES($1,'1',$1,'{}')", code)
		if err := svc.ensureDefaultPlan(ctx, ProcessorManifest{Code: code, Version: "1", Name: code, Raw: []byte("{}")}); err != nil {
			t.Fatal(err)
		}
	}
	run("INSERT INTO processing_tasks(id,workspace_id,name,target_type,target_id,created_by) VALUES($1,$2,'Test','device',$3,$4)", task, ws, uuid.New(), owner)
	run(`INSERT INTO processing_task_versions(task_id,version,processor_code,processor_version,processor_manifest_json,start_at,created_by,plan_id,plan_version)
        SELECT $1,1,code,'1','{}',now(),$2,id,1 FROM processing_plans WHERE code='image_summary'`, task, owner)
	execID := uuid.New()
	run("INSERT INTO processing_executions(id,task_id,task_version,input_key,status) VALUES($1,$2,1,'test','success')", execID, task)
	run("INSERT INTO processing_results(id,execution_id,output_code,kind,numeric_value) VALUES(gen_random_uuid(),$1,'width','metric',100)", execID)
	testdb.ApplyAfter(t, db, 70)
	current, err := svc.GetTask(ctx, ws, task)
	if err != nil || current.Status != "paused" || current.PlanID == nil {
		t.Fatal(current.Status, err)
	}
	if _, err = svc.SetStatus(ctx, ws, task, "active"); err == nil {
		t.Fatal("resumed a retired processor")
	}
	if _, err = svc.PublishPlan(ctx, *current.PlanID); err == nil {
		t.Fatal("published a retired processor")
	}
	for _, published := range []bool{true, false} {
		plans, err := svc.ListPlans(ctx, published)
		if err != nil || len(plans) != 2 {
			t.Fatal(plans, err)
		}
		for _, plan := range plans {
			if plan.ProcessorCode == "image_summary" {
				t.Fatal("retired plan still visible")
			}
		}
	}
	processors, err := svc.ListProcessors(ctx)
	if err != nil || len(processors) != 2 {
		t.Fatal(processors, err)
	}
	items, err := svc.ListExecutions(ctx, ws, task)
	if err != nil || len(items) != 1 || len(items[0].Results) != 1 || items[0].Results[0].OutputCode != "width" {
		t.Fatal(items, err)
	}
}
