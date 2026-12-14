package task

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"
)

type QueueSnapshot struct {
	ObservedAt time.Time     `json:"observed_at"`
	Queues     []QueueStatus `json:"queues"`
	Scans      []ScanStatus  `json:"scans"`
}

type QueueStatus struct {
	Name              string         `json:"name"`
	Paused            bool           `json:"paused"`
	Concurrency       int            `json:"concurrency"`
	Pending           int            `json:"pending"`
	OldestWaitSeconds int64          `json:"oldest_wait_seconds"`
	Active            int            `json:"active"`
	Retry             int            `json:"retry"`
	Scheduled         int            `json:"scheduled"`
	Archived          int            `json:"archived"`
	ProcessedTotal    int            `json:"processed_total"`
	FailedTotal       int            `json:"failed_total"`
	PendingSample     map[string]int `json:"pending_sample"`
	ActiveSample      map[string]int `json:"active_sample"`
}

type ScanStatus struct {
	Type      string     `json:"type"`
	State     string     `json:"state"`
	StartedAt *time.Time `json:"started_at,omitempty"`
	LastRun   *ScanRun   `json:"last_run,omitempty"`
}

type ScanRun struct {
	FinishedAt time.Time `json:"finished_at"`
	DurationMS int64     `json:"duration_ms"`
	Processed  int       `json:"processed"`
	Failed     bool      `json:"failed"`
}

const scanKeyPrefix = "ieswatch:monitor:last-scan:"

// Successful ticks disappear immediately from Asynq. Keep just the most recent
// processor result, never the task payload or the error (which may contain secrets).
type observedScan struct {
	processor ProcessingProcessor
	redis     *redis.Client
	kind      string
}

func ObserveScan(r *redis.Client, kind string, p ProcessingProcessor) ProcessingProcessor {
	return observedScan{p, r.WithTimeout(250 * time.Millisecond), kind}
}

func (s observedScan) ProcessAvailable(ctx context.Context, limit int) (int, error) {
	start := time.Now()
	n, err := s.processor.ProcessAvailable(ctx, limit)
	run := ScanRun{FinishedAt: time.Now().UTC(), DurationMS: time.Since(start).Milliseconds(), Processed: n, Failed: err != nil}
	// Best effort only. A monitoring failure must never retry business work.
	if raw, marshalErr := json.Marshal(run); marshalErr == nil {
		writeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 500*time.Millisecond)
		defer cancel()
		_ = s.redis.Set(writeCtx, scanKeyPrefix+s.kind, raw, 7*24*time.Hour).Err()
	}
	return n, err
}

// Inspect only the platform's queues. A new installation may not have
// enqueued anything yet, even when a worker is already listening.
func ReadQueues(ctx context.Context, r *redis.Client) (*QueueSnapshot, error) {
	if r == nil {
		return nil, errors.New("queue redis unavailable")
	}
	i := asynq.NewInspectorFromRedisClient(r)
	names, err := i.Queues()
	if err != nil {
		return nil, err
	}
	servers, err := i.Servers()
	if err != nil {
		return nil, err
	}
	var result QueueSnapshot
	for _, name := range []string{QueueExports, QueueProcessing, QueueAlerts} {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		q := QueueStatus{Name: name, PendingSample: map[string]int{}, ActiveSample: map[string]int{}}
		for _, s := range servers {
			if s.Status == "active" && s.Queues[name] > 0 {
				q.Concurrency += s.Concurrency
			}
		}
		if slices.Contains(names, name) {
			info, err := i.GetQueueInfo(name)
			if err != nil {
				return nil, err
			}
			q.Paused, q.Pending, q.Active = info.Paused, info.Pending, info.Active
			q.Retry, q.Scheduled, q.Archived = info.Retry, info.Scheduled, info.Archived
			q.ProcessedTotal, q.FailedTotal = info.ProcessedTotal, info.FailedTotal
			if q.Pending > 0 {
				q.OldestWaitSeconds = max(0, int64(info.Latency/time.Second))
				items, err := i.ListPendingTasks(name, asynq.PageSize(50))
				if err != nil {
					return nil, err
				}
				countSample(q.PendingSample, items)
			}
			if q.Active > 0 {
				items, err := i.ListActiveTasks(name, asynq.PageSize(50))
				if err != nil {
					return nil, err
				}
				countSample(q.ActiveSample, items)
			}
		}
		result.Queues = append(result.Queues, q)
	}

	for _, spec := range []struct{ queue, kind string }{
		{QueueProcessing, TypeProcessingScan}, {QueueAlerts, TypeInspectionScan}, {QueueAlerts, TypeAlertScan},
	} {
		scan := ScanStatus{Type: spec.kind, State: "idle"}
		info, err := i.GetTaskInfo(spec.queue, spec.kind)
		switch {
		case err == nil:
			scan.State = info.State.String()
		case errors.Is(err, asynq.ErrTaskNotFound), errors.Is(err, asynq.ErrQueueNotFound):
		default:
			return nil, err
		}
		raw, err := r.Get(ctx, scanKeyPrefix+spec.kind).Bytes()
		if err != nil && !errors.Is(err, redis.Nil) {
			return nil, err
		}
		var last ScanRun
		if err == nil && json.Unmarshal(raw, &last) == nil && !last.FinishedAt.IsZero() {
			scan.LastRun = &last
		}
		if scan.State == "active" {
			scan.StartedAt = scanStart(servers, spec.queue, scan)
		}
		result.Scans = append(result.Scans, scan)
	}
	result.ObservedAt = time.Now().UTC()
	return &result, nil
}

// Heartbeats lag short tasks and singleton IDs are reused. A heartbeat
// preceding the last completed scan belongs to an earlier execution.
func scanStart(servers []*asynq.ServerInfo, queue string, scan ScanStatus) *time.Time {
	for _, s := range servers {
		for _, w := range s.ActiveWorkers {
			if w.Queue != queue || w.TaskID != scan.Type || w.TaskType != scan.Type || w.Started.IsZero() {
				continue
			}
			if scan.LastRun == nil || w.Started.After(scan.LastRun.FinishedAt) {
				return &w.Started
			}
		}
	}
	return nil
}

// Never enumerate an entire backlog. Count the oldest pending items and
// distinguish obsolete scheduler ticks from actual jobs.
func countSample(counts map[string]int, items []*asynq.TaskInfo) {
	for _, t := range items {
		kind := t.Type
		switch kind {
		case TypeAlertScan, TypeInspectionScan, TypeProcessingScan:
			if legacyTick(kind, t.ID, t.Payload) {
				kind = "legacy_scan"
			}
		case TypeExportJob, TypeSourceSync:
		default:
			kind = "other"
		}
		counts[kind]++
	}
}
