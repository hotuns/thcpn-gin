package processing

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/testdb"
)

func TestLiveScanOverlapAndCatchup(t *testing.T) {
	now := time.Now().UTC()
	day := 24 * time.Hour
	task := executionCandidate{StartAt: now.Add(-365 * day)}
	from, to := task.scanWindow(now, day)
	if !from.Equal(now.Add(-liveOverlap)) || !to.Equal(now) {
		t.Fatal("initial scan should start with recent images", from, to)
	}
	past := now.Add(-3 * day)
	task.ResumeFrom = &past
	from, to = task.scanWindow(now, day)
	if !from.Equal(past) || to.Sub(from) != day {
		t.Fatal("restart skipped part of the outage", from, to)
	}
	task.Historical = true
	from, to = task.scanWindow(now, day)
	if !from.Equal(past) || to.Sub(from) != day {
		t.Fatal("unexpected historical overlap", from, to)
	}
	task.StartAt = now.Add(-time.Minute)
	task.Historical = false
	from, to = task.scanWindow(now, day)
	if !from.Equal(task.StartAt) || !to.Equal(now) {
		t.Fatal("before task start", from, to)
	}
}

func TestScanProgressSurvivesRestartAndRespectsTaskVersion(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	owner, ws, id := uuid.New(), uuid.New(), uuid.New()
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	run("INSERT INTO users(id,name,email) VALUES($1,'Owner','scan@example.test')", owner)
	run("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)", ws, owner)
	run("INSERT INTO processing_processors(code,version,name,manifest_json) VALUES('test','1','Test','{}')")
	run("INSERT INTO processing_tasks(id,workspace_id,name,target_type,target_id,created_by) VALUES($1,$2,'Test','device',$3,$4)", id, ws, uuid.New(), owner)
	run("INSERT INTO processing_task_versions(task_id,version,processor_code,processor_version,processor_manifest_json,start_at,created_by) SELECT $1,i,'test','1','{}',now()-interval '90 days',$2 FROM generate_series(1,2) i", id, owner)
	engine := &Engine{db: db}
	day := 24 * time.Hour
	now := time.Now().UTC().Truncate(time.Microsecond)
	task := executionCandidate{TaskID: id, TaskVersion: 1, StartAt: now.Add(-90 * day), Historical: true}
	from, to := task.scanWindow(now, 30*day)
	record := func(capped, failed bool) {
		t.Helper()
		if err := engine.recordScan(ctx, task, from, to, now, capped, failed); err != nil {
			t.Fatal(err)
		}
		if err := db.QueryRow(ctx, "SELECT resume_from FROM processing_scan_progress WHERE task_id=$1 AND task_version=1 AND historical", id).Scan(&task.ResumeFrom); err != nil {
			t.Fatal(err)
		}
	}
	record(true, false)
	if task.ResumeFrom == nil || !task.ResumeFrom.Equal(from) {
		t.Fatal("capped scan skipped inputs")
	}
	record(false, false)
	engine = &Engine{db: db}
	from, to = task.scanWindow(now, 30*day)
	if !from.Equal(now.Add(-60 * day)) {
		t.Fatal(from)
	}
	record(false, true)
	if !task.ResumeFrom.Equal(from) {
		t.Fatal("error advanced progress")
	}
	record(false, false)
	from, to = task.scanWindow(now, 30*day)
	record(false, false)
	if task.ResumeFrom != nil {
		t.Fatal("completed historical pass did not reset")
	}
	var n int
	if err := db.QueryRow(ctx, "SELECT count(*) FROM processing_scan_progress WHERE task_version=1 AND historical AND next_scan_at > now()+interval '23 hours'").Scan(&n); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	task.Historical = false
	task.ResumeFrom = nil
	from, to = task.scanWindow(now, 30*day)
	if err := engine.recordScan(ctx, task, from, to, now, false, false); err != nil {
		t.Fatal(err)
	}
	var liveFrom time.Time
	if err := db.QueryRow(ctx, "SELECT resume_from FROM processing_scan_progress WHERE task_id=$1 AND NOT historical", id).Scan(&liveFrom); err != nil || !liveFrom.Equal(now.Add(-liveOverlap)) {
		t.Fatal(liveFrom, err)
	}
	run("UPDATE processing_tasks SET current_version=2 WHERE id=$1", id)
	if _, err := engine.ProcessAvailable(ctx, 20); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, "SELECT count(*) FROM processing_scan_progress WHERE task_version=2 AND historical AND resume_from IS NULL").Scan(&n); err != nil || n != 1 {
		t.Fatal(n, err)
	}
}
