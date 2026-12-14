package task

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"
)

func TestQueueSnapshotEmptyAndScanResults(t *testing.T) {
	ctx := t.Context()
	m := miniredis.RunT(t)
	r := redis.NewClient(&redis.Options{Addr: m.Addr()})
	defer r.Close()
	fail := errors.New("private connection details")
	p := ObserveScan(r, TypeInspectionScan, scanFunc(func(context.Context, int) (int, error) { return 7, fail }))
	if n, err := p.ProcessAvailable(ctx, 100); n != 7 || err != fail {
		t.Fatal(n, err)
	}
	s, err := ReadQueues(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range s.Queues {
		if q.Pending != 0 || q.Concurrency != 0 || q.Active != 0 {
			t.Fatal(q)
		}
	}
	if len(s.Queues) != 3 || len(s.Scans) != 3 {
		t.Fatal(s)
	}
	scan := s.Scans[1]
	if scan.State != "idle" || scan.Type != TypeInspectionScan || scan.LastRun == nil || !scan.LastRun.Failed || scan.LastRun.Processed != 7 {
		t.Fatal(scan)
	}
	body, _ := json.Marshal(s)
	if strings.Contains(string(body), fail.Error()) {
		t.Fatal("exposed underlying error")
	}
	m.FastForward(8 * 24 * time.Hour)
	if s, err = ReadQueues(ctx, r); err != nil || s.Scans[1].LastRun != nil {
		t.Fatal(s, err)
	}
	if err = r.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err = ReadQueues(ctx, r); err == nil {
		t.Fatal("redis failure reported as empty queue")
	}
	if n, err := p.ProcessAvailable(ctx, 100); n != 7 || err != fail {
		t.Fatal(n, err)
	}
}

func TestQueueSampleSanitized(t *testing.T) {
	counts := map[string]int{}
	countSample(counts, []*asynq.TaskInfo{
		{Type: TypeProcessingScan, ID: TypeProcessingScan},
		{Type: TypeProcessingScan, ID: uuid.NewString()},
		{Type: TypeSourceSync, Payload: []byte("private")},
		{Type: "private"},
	})
	for _, k := range []string{TypeProcessingScan, TypeSourceSync, "legacy_scan", "other"} {
		if counts[k] != 1 {
			t.Fatal(counts)
		}
	}
	if len(counts) != 4 {
		t.Fatal(counts)
	}
}

func TestScanStartIgnoresOldHeartbeat(t *testing.T) {
	last := time.Now()
	scan := ScanStatus{Type: TypeAlertScan, State: "active", LastRun: &ScanRun{FinishedAt: last}}
	worker := &asynq.WorkerInfo{Queue: QueueAlerts, TaskType: TypeAlertScan, TaskID: TypeAlertScan, Started: last.Add(-time.Second)}
	servers := []*asynq.ServerInfo{{ActiveWorkers: []*asynq.WorkerInfo{worker}}}
	if scanStart(servers, QueueAlerts, scan) != nil {
		t.Fatal("used heartbeat for previous scan")
	}
	worker.Started = last.Add(time.Second)
	if start := scanStart(servers, QueueAlerts, scan); start == nil || !start.Equal(worker.Started) {
		t.Fatal(start)
	}
}
