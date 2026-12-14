package task

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"
)

func TestSingletonTicksOutliveOldTTLAndRecoverFromArchive(t *testing.T) {
	m := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: m.Addr()})
	defer redisClient.Close()
	c := NewClient(redisClient)
	for _, tc := range []struct {
		kind, queue string
		enqueue     func(context.Context) error
	}{{TypeProcessingScan, QueueProcessing, c.EnqueueProcessingScan}, {TypeAlertScan, QueueAlerts, c.EnqueueAlertScan}, {TypeInspectionScan, QueueAlerts, c.EnqueueInspectionScan}} {
		for range 3 {
			if err := tc.enqueue(t.Context()); err != nil {
				t.Fatal(err)
			}
			m.FastForward(24 * time.Hour)
		}
		if err := c.inspector.ArchiveTask(tc.queue, tc.kind); err != nil {
			t.Fatal(err)
		}
		if err := tc.enqueue(t.Context()); err != nil {
			t.Fatal(err)
		}
		info, err := c.inspector.GetTaskInfo(tc.queue, tc.kind)
		if err != nil || info.State != asynq.TaskStatePending || info.Type != tc.kind {
			t.Fatal(tc.kind, info, err)
		}
	}
	for q, want := range map[string]int{QueueProcessing: 1, QueueAlerts: 2} {
		pending, err := c.inspector.ListPendingTasks(q)
		if err != nil || len(pending) != want {
			t.Fatal(q, len(pending), err)
		}
	}
}

func TestSkipOnlyObsoleteScanTicks(t *testing.T) {
	id := uuid.NewString()
	for _, kind := range []string{TypeProcessingScan, TypeAlertScan, TypeInspectionScan} {
		if !legacyTick(kind, id, nil) || legacyTick(kind, kind, nil) || legacyTick(kind, id, []byte("{}")) || legacyTick(kind, "custom", nil) {
			t.Fatal(kind)
		}
	}
	for _, kind := range []string{TypeExportJob, TypeSourceSync, "other"} {
		if legacyTick(kind, id, nil) {
			t.Fatal(kind)
		}
	}
}
