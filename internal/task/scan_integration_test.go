package task

import (
	"context"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"
)

type scanFunc func(context.Context, int) (int, error)

func (f scanFunc) ProcessAvailable(ctx context.Context, n int) (int, error) { return f(ctx, n) }

type signalExport struct{ done chan uuid.UUID }

func (f signalExport) ProcessJob(_ context.Context, id uuid.UUID) (bool, error) {
	f.done <- id
	return true, nil
}

// Run only on a disposable Redis instance. The blocked scan simulates slow
// upstream I/O while all three queues are drained through real Asynq servers.
func TestScanPoolsAndLegacyDrain(t *testing.T) {
	addr := os.Getenv("THCPN_TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("requires disposable THCPN_TEST_REDIS_ADDR")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	r := redis.NewClient(&redis.Options{Addr: addr})
	defer r.Close()
	if n, err := r.DBSize(ctx).Result(); err != nil || n != 0 {
		t.Fatal("test Redis must be empty", n, err)
	}
	c := NewClient(r)
	for _, kind := range []string{TypeProcessingScan, TypeInspectionScan, TypeAlertScan} {
		q := QueueAlerts
		if kind == TypeProcessingScan {
			q = QueueProcessing
		}
		for range 60 {
			if _, err := c.client.EnqueueContext(ctx, asynq.NewTask(kind, nil), asynq.Queue(q)); err != nil {
				t.Fatal(err)
			}
		}
	}
	snapshot, err := ReadQueues(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	if q := snapshot.Queues[2]; q.Pending != 120 || q.PendingSample["legacy_scan"] != 50 || q.Concurrency != 0 {
		t.Fatal("expected bounded sample of old ticks", q)
	}
	if err := c.inspector.PauseQueue(QueueAlerts); err != nil {
		t.Fatal(err)
	}
	if err := c.EnqueueAlertScan(ctx); err != nil {
		t.Fatal(err)
	}
	if err := c.inspector.ArchiveTask(QueueAlerts, TypeAlertScan); err != nil {
		t.Fatal(err)
	}
	snapshot, err = ReadQueues(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	if q := snapshot.Queues[2]; !q.Paused || q.Archived != 1 || q.Pending != 120 || snapshot.Scans[2].State != "archived" {
		t.Fatal("paused queue or archived scan not reported", q, snapshot.Scans)
	}
	if err := c.inspector.UnpauseQueue(QueueAlerts); err != nil {
		t.Fatal(err)
	}
	blocked := make(chan struct{})
	started := make(chan struct{}, 2)
	export := signalExport{make(chan uuid.UUID, 1)}
	var calls atomic.Int32
	processing := scanFunc(func(ctx context.Context, n int) (int, error) {
		calls.Add(1)
		select {
		case started <- struct{}{}:
		default:
		}
		select {
		case <-blocked:
			return 0, nil
		case <-ctx.Done():
			return 0, ctx.Err()
		}
	})
	health := make(chan int, 128)
	check := scanFunc(func(_ context.Context, n int) (int, error) { health <- n; return 0, nil })
	servers, mux := NewWorkerServers(r, export, nil, 1, processing)
	RegisterAlertHandler(mux, check, nil)
	RegisterInspectionHandler(mux, check, nil)
	for _, srv := range servers {
		if err := srv.Start(mux); err != nil {
			t.Fatal(err)
		}
		defer srv.Shutdown()
	}
	defer close(blocked)
	if err := c.EnqueueProcessingScan(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	for range 4 {
		if err := c.EnqueueProcessingScan(ctx); err != nil {
			t.Fatal(err)
		}
	}
	id := uuid.New()
	for _, err := range []error{c.EnqueueAlertScan(ctx), c.EnqueueInspectionScan(ctx), c.EnqueueExportJob(ctx, id)} {
		if err != nil {
			t.Fatal(err)
		}
	}
	select {
	case got := <-export.done:
		if got != id {
			t.Fatal(got)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	counts := map[int]int{}
	for range 2 {
		select {
		case n := <-health:
			counts[n]++
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	if counts[100] != 1 || counts[20] != 1 || len(health) != 0 || calls.Load() != 1 {
		t.Fatal("duplicate or missed scans", counts, calls.Load())
	}
	for _, q := range []string{QueueProcessing, QueueAlerts, QueueExports} {
		info, err := c.inspector.GetQueueInfo(q)
		if err != nil || info.Pending != 0 || info.Archived != 0 || info.Retry != 0 {
			t.Fatal(q, info, err)
		}
	}
	snapshot, err = ReadQueues(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	if q := snapshot.Queues[1]; q.Concurrency != ProcessingConcurrency || q.Active != 1 || q.ActiveSample[TypeProcessingScan] != 1 || snapshot.Scans[0].State != "active" {
		t.Fatal("blocked processor missing from monitor", q, snapshot.Scans)
	}
}
