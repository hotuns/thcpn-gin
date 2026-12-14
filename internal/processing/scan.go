package processing

import (
	"context"
	"time"
)

// Live scans overlap for late uploads and image pairs. A separate sweep
// revisits older frames, including uploads delayed by more than this overlap.
const liveOverlap = 2 * time.Hour

func (task executionCandidate) scanWindow(now time.Time, maxWindow time.Duration) (time.Time, time.Time) {
	from := task.StartAt
	if task.ResumeFrom != nil && task.ResumeFrom.Before(now) {
		if task.ResumeFrom.After(from) {
			from = *task.ResumeFrom
		}
	} else if !task.Historical && now.Sub(from) > liveOverlap {
		from = now.Add(-liveOverlap)
	}
	to := from.Add(maxWindow)
	if to.After(now) {
		to = now
	}
	return from, to
}

// Advance only after a complete window. The execution unique key lets a
// capped or interrupted page be replayed without duplicating completed work.
func (e *Engine) recordScan(ctx context.Context, task executionCandidate, from, to, end time.Time, capped, failed bool) error {
	cursor := &to
	next := time.Now().UTC()
	switch {
	case failed || capped:
		cursor = &from
		if failed {
			next = next.Add(time.Minute)
		}
	case task.Historical && !to.Before(end):
		cursor = nil
		next = next.Add(24 * time.Hour)
	case !task.Historical:
		overlapStart := to.Add(-liveOverlap)
		if overlapStart.Before(task.StartAt) {
			overlapStart = task.StartAt
		}
		cursor = &overlapStart
		if !to.Before(end) {
			next = next.Add(time.Minute)
		}
	}
	return e.saveProgress(ctx, task, cursor, next)
}

func (e *Engine) saveProgress(ctx context.Context, task executionCandidate, cursor *time.Time, next time.Time) error {
	_, err := e.db.Exec(ctx, `INSERT INTO processing_scan_progress(task_id,task_version,historical,resume_from,next_scan_at)
VALUES ($1,$2,$3,$4,$5)
ON CONFLICT (task_id,task_version,historical) DO UPDATE SET
resume_from=EXCLUDED.resume_from,next_scan_at=EXCLUDED.next_scan_at,updated_at=now()`,
		task.TaskID, task.TaskVersion, task.Historical, cursor, next)
	return err
}
