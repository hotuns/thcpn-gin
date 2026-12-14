package task

import (
	"context"
	"errors"
	"log/slog"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/hibiken/asynq"
	"github.com/redis/go-redis/v9"

	"thcpn-gin/internal/apperr"
)

const (
	ProcessingConcurrency = 2 // One singleton scan and room for a source sync.
	AlertConcurrency      = 2 // Rule evaluation and device inspection can overlap.
)

func (c *Client) EnqueueProcessingScan(ctx context.Context) error {
	return c.enqueueScan(ctx, QueueProcessing, TypeProcessingScan, 2*time.Hour, 2)
}

func (c *Client) EnqueueAlertScan(ctx context.Context) error {
	return c.enqueueScan(ctx, QueueAlerts, TypeAlertScan, 55*time.Second, 2)
}

func (c *Client) EnqueueInspectionScan(ctx context.Context) error {
	return c.enqueueScan(ctx, QueueAlerts, TypeInspectionScan, 50*time.Second, 0)
}

// TaskID is held until completion, including while pending, running and retrying.
// An archived task retains its ID too. Requeue just that tick on the next poll
// so that a failure, timeout or worker crash cannot disable future scans.
func (c *Client) enqueueScan(ctx context.Context, queue, kind string, timeout time.Duration, retries int) error {
	if c == nil || c.client == nil {
		return apperr.New(apperr.KindInternal, "task client is not configured")
	}
	_, err := c.client.EnqueueContext(ctx, asynq.NewTask(kind, nil), asynq.Queue(queue), asynq.TaskID(kind), asynq.MaxRetry(retries), asynq.Timeout(timeout))
	if !errors.Is(err, asynq.ErrTaskIDConflict) {
		return err
	}
	item, err := c.inspector.GetTaskInfo(queue, kind)
	if errors.Is(err, asynq.ErrTaskNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if item.State == asynq.TaskStateArchived && item.Type == kind && len(item.Payload) == 0 {
		return c.inspector.RunTask(queue, kind)
	}
	return nil
}

func RegisterInspectionHandler(mux *asynq.ServeMux, processor ProcessingProcessor, logger *slog.Logger) {
	registerScan(mux, TypeInspectionScan, processor, 100, logger)
}

func RegisterAlertHandler(mux *asynq.ServeMux, processor AlertProcessor, logger *slog.Logger) {
	registerScan(mux, TypeAlertScan, processor, 20, logger)
}

// Old ticks were assigned random UUIDs. They have no time window or business
// payload; the current singleton scans all due work. Let Asynq acknowledge
// those obsolete ticks normally without deleting any queue or business job.
func legacyTick(kind, id string, payload []byte) bool {
	if len(payload) != 0 || (kind != TypeProcessingScan && kind != TypeAlertScan && kind != TypeInspectionScan) {
		return false
	}
	_, err := uuid.Parse(id)
	return err == nil
}

func registerScan(mux *asynq.ServeMux, kind string, processor ProcessingProcessor, limit int, logger *slog.Logger) {
	var skipped atomic.Uint64
	mux.HandleFunc(kind, func(ctx context.Context, t *asynq.Task) error {
		id, _ := asynq.GetTaskID(ctx)
		if legacyTick(t.Type(), id, t.Payload()) {
			if n := skipped.Add(1); logger != nil && (n == 1 || n%1000 == 0) {
				logger.Info("obsolete scan ticks acknowledged", "type", kind, "count", n)
			}
			return nil
		}
		if processor == nil {
			return apperr.New(apperr.KindInternal, "scan processor is not configured")
		}
		start := time.Now()
		processed, err := processor.ProcessAvailable(ctx, limit)
		if logger != nil {
			logger.Info("scan handled", "type", kind, "processed", processed, "duration_ms", time.Since(start).Milliseconds(), "failed", err != nil)
		}
		return err
	})
}

// Separate pools: queue weights alone cannot reserve slots during long scans.
func NewWorkerServers(client redis.UniversalClient, exports ExportProcessor, logger *slog.Logger, concurrency int, engine ProcessingProcessor) ([]*asynq.Server, *asynq.ServeMux) {
	if concurrency <= 0 {
		concurrency = 5
	}
	mux := asynq.NewServeMux()
	RegisterExportHandlers(mux, exports, logger)
	registerScan(mux, TypeProcessingScan, engine, 20, logger)
	server := func(queue string, n int) *asynq.Server {
		return asynq.NewServerFromRedisClient(client, asynq.Config{
			Concurrency: n, Queues: map[string]int{queue: 1},
			Logger: SlogLogger{Logger: logger}, ErrorHandler: exportTaskErrorHandler(logger),
		})
	}
	return []*asynq.Server{server(QueueExports, concurrency), server(QueueProcessing, ProcessingConcurrency), server(QueueAlerts, AlertConcurrency)}, mux
}
