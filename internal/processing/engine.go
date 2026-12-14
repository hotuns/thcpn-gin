package processing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/media"
	"thcpn-gin/internal/objectstore"
)

var errInvalidPhoto = errors.New("invalid photo")

type Engine struct {
	db     *pgxpool.Pool
	client *Client
	media  *media.Service
	store  objectstore.Store
	http   *http.Client
}

type executionCandidate struct {
	Historical       bool
	ResumeFrom       *time.Time
	WorkspaceID      uuid.UUID
	TargetID         uuid.UUID
	TargetType       string
	Legacy           bool
	InputIssue       string
	TaskID           uuid.UUID
	TaskVersion      int32
	ProcessorCode    string
	ProcessorVersion string
	Manifest         json.RawMessage
	Config           json.RawMessage
	StartAt          time.Time
}

type processorOutput struct {
	Code        string          `json:"code"`
	Kind        string          `json:"kind"`
	Value       json.RawMessage `json:"value"`
	Unit        *string         `json:"unit"`
	ObservedAt  *time.Time      `json:"observed_at"`
	URL         string          `json:"url"`
	ContentType string          `json:"content_type"`
}

func NewEngine(db *pgxpool.Pool, client *Client, mediaService *media.Service, store objectstore.Store) *Engine {
	return &Engine{db: db, client: client, media: mediaService, store: store, http: &http.Client{Timeout: 2 * time.Minute}}
}

func (e *Engine) ProcessAvailable(ctx context.Context, limit int) (int, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := e.db.Query(ctx, `
SELECT t.id,t.workspace_id,t.target_id,t.target_type,v.legacy_inputs,t.input_issue,t.current_version, v.processor_code, v.processor_version, v.processor_manifest_json, v.config_json, v.start_at, lane.historical, p.resume_from
FROM processing_tasks t
JOIN processing_task_versions v ON v.task_id=t.id AND v.version=t.current_version
JOIN processing_processors a ON a.code=v.processor_code AND a.version=v.processor_version AND a.enabled
CROSS JOIN (VALUES (false),(true)) AS lane(historical)
LEFT JOIN processing_scan_progress p ON p.task_id=t.id AND p.task_version=t.current_version AND p.historical=lane.historical
WHERE t.status='active' AND (p.next_scan_at IS NULL OR p.next_scan_at<=now())
  AND (NOT lane.historical OR (v.start_at < now() - $1::interval AND t.input_issue=''))
  AND COALESCE(v.processor_manifest_json->>'category','') <> 'timeseries'
ORDER BY lane.historical, p.next_scan_at NULLS FIRST, t.updated_at, t.id`, liveOverlap)
	if err != nil {
		return 0, apperr.Wrap(apperr.KindInternal, "list runnable processing tasks", err)
	}
	defer rows.Close()
	candidates := []executionCandidate{}
	for rows.Next() {
		var item executionCandidate
		if err := rows.Scan(&item.TaskID, &item.WorkspaceID, &item.TargetID, &item.TargetType, &item.Legacy, &item.InputIssue, &item.TaskVersion, &item.ProcessorCode, &item.ProcessorVersion, &item.Manifest, &item.Config, &item.StartAt, &item.Historical, &item.ResumeFrom); err != nil {
			return 0, apperr.Wrap(apperr.KindInternal, "scan runnable processing task", err)
		}
		candidates = append(candidates, item)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	var failures []error
	processed := 0
	historyWindows := 0
	for _, candidate := range candidates {
		if ctx.Err() != nil {
			return processed, ctx.Err()
		}
		if candidate.Historical {
			if historyWindows >= 4 {
				break
			}
			historyWindows++
		}
		// Rotate between tasks during backfills, even when a single camera
		// has thousands of new frames.
		budget := min(5, limit-processed)
		if len(candidates) == 1 {
			budget = limit
		}
		count, err := e.processTask(ctx, candidate, budget)
		processed += count
		if err != nil {
			failures = append(failures, fmt.Errorf("processing task %s: %w", candidate.TaskID, err))
		}
		if processed >= limit {
			break
		}
	}
	return processed, errors.Join(failures...)
}

func (e *Engine) processTask(ctx context.Context, task executionCandidate, limit int) (count int, err error) {
	// An invalid historical task must not monopolize a limited backfill slot.
	// Keep its cursor intact and let other tasks take the next turn.
	attempted := false
	defer func() {
		if !attempted && task.Historical && ctx.Err() == nil {
			err = errors.Join(err, e.saveProgress(ctx, task, task.ResumeFrom, time.Now().Add(time.Minute)))
		}
	}()
	var contract struct {
		Category  string `json:"category"`
		Alignment struct {
			ToleranceSeconds int `json:"tolerance_seconds"`
		} `json:"alignment"`
	}
	if err := json.Unmarshal(task.Manifest, &contract); err != nil {
		return 0, apperr.Wrap(apperr.KindInternal, "decode processor execution contract", err)
	}
	if contract.Category == "timeseries" {
		return 0, nil
	}
	inputs, err := e.taskInputs(ctx, task.TaskID, task.TaskVersion)
	if err != nil || len(inputs) == 0 {
		return 0, err
	}
	for _, input := range inputs {
		if input.SourceType != "data_stream" || input.SourceID == nil {
			return 0, nil
		}
	}
	if task.WorkspaceID != uuid.Nil {
		in := CreateInput{WorkspaceID: task.WorkspaceID, TargetID: task.TargetID, TargetType: task.TargetType, ProcessorCode: task.ProcessorCode, Inputs: inputs}
		svc := Service{db: e.db}
		err = svc.validateInputCapabilities(ctx, in, task.Manifest, task.Legacy)
		if err != nil && apperr.KindOf(err) != apperr.KindInvalidArgument {
			return 0, err
		}
		issue := ""
		if err != nil {
			issue = apperr.MessageOf(err)
		}
		if issue != task.InputIssue {
			if _, err := e.db.Exec(ctx, `UPDATE processing_tasks SET input_issue=$1 WHERE id=$2 AND current_version=$3 AND status='active'`, issue, task.TaskID, task.TaskVersion); err != nil {
				return 0, err
			}
		}
		if issue != "" {
			return 0, nil
		}
	}
	end := time.Now().UTC()
	if !task.StartAt.Before(end) {
		return 0, nil
	}
	tolerance := time.Duration(contract.Alignment.ToleranceSeconds) * time.Second
	if tolerance <= 0 {
		tolerance = 2 * time.Minute
	}
	window := min(e.media.MaxQueryWindow(ctx), 30*24*time.Hour)
	start, stop := task.scanWindow(end, window)
	if !start.Before(stop) {
		return 0, nil
	}
	attempted = true
	streams, err := readImageWindow(ctx, e.media.List, inputs, task.StartAt, end, start, stop, window, tolerance)
	if err == nil && len(streams[inputs[0].SlotCode]) > 0 {
		count, err = e.processImages(ctx, task, inputs, streams, tolerance, limit)
	}
	if ctx.Err() != nil {
		return count, ctx.Err()
	}
	return count, errors.Join(err, e.recordScan(ctx, task, start, stop, end, count == limit, err != nil))
}

// Only the anchor stream owns the window. Other streams include the matching
// tolerance on both edges, so a pair split by a page or time boundary survives.
func readImageWindow(ctx context.Context, list func(context.Context, media.QueryInput) (media.ListResult, error),
	inputs []TaskInput, taskStart, taskEnd, start, stop time.Time, window, tolerance time.Duration,
) (map[string][]media.Item, error) {
	streams := make(map[string][]media.Item, len(inputs))
	for index, input := range inputs {
		from, to := start, stop
		if index > 0 {
			if from.Sub(taskStart) >= tolerance {
				from = from.Add(-tolerance)
			} else {
				from = taskStart
			}
			if taskEnd.Sub(to) >= tolerance {
				to = to.Add(tolerance)
			} else {
				to = taskEnd
			}
		}
		var items []media.Item
		for from.Before(to) {
			until := from.Add(window)
			if until.After(to) {
				until = to
			}
			for page := 1; ; page++ {
				result, err := list(ctx, media.QueryInput{DataStreamID: input.SourceID, MediaType: "image",
					StartTime: from, EndTime: until, Page: page, AllowUnassigned: true})
				if err != nil {
					return nil, err
				}
				for _, item := range result.Items {
					if item.CapturedAt.Before(from) || item.CapturedAt.After(until) {
						continue
					}
					if item.CapturedAt.Equal(until) && until.Before(taskEnd) && (index == 0 || until.Before(to)) {
						continue
					}
					items = append(items, item)
				}
				if len(result.Items) == 0 || len(result.Items) < result.PageSize || page*result.PageSize >= result.Total {
					break
				}
			}
			from = until
		}
		if len(items) == 0 {
			return nil, nil
		}
		sort.SliceStable(items, func(i, j int) bool { return items[i].CapturedAt.Before(items[j].CapturedAt) })
		streams[input.SlotCode] = items
	}
	return streams, nil
}

func (e *Engine) processImages(ctx context.Context, task executionCandidate, inputs []TaskInput, streams map[string][]media.Item, tolerance time.Duration, limit int) (int, error) {
	base := streams[inputs[0].SlotCode]
	// Avoid an INSERT round trip for every previously processed image. The
	// unique constraint remains authoritative when workers run concurrently.
	rows, err := e.db.Query(ctx, `SELECT input_key FROM processing_executions
WHERE task_id=$1 AND task_version=$2 AND observed_at BETWEEN $3 AND $4`,
		task.TaskID, task.TaskVersion, base[0].CapturedAt, base[len(base)-1].CapturedAt)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	seen := make(map[string]bool)
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return 0, err
		}
		seen[key] = true
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	processed := 0
	for _, anchor := range base {
		if processed >= limit {
			break
		}
		selected := map[string]media.Item{inputs[0].SlotCode: anchor}
		valid := true
		for _, input := range inputs[1:] {
			item, ok := nearestMedia(streams[input.SlotCode], anchor.CapturedAt, tolerance)
			if !ok {
				valid = false
				break
			}
			selected[input.SlotCode] = item
		}
		if !valid {
			continue
		}
		keyParts := make([]string, 0, len(inputs))
		for _, input := range inputs {
			item := selected[input.SlotCode]
			keyParts = append(keyParts, input.SlotCode+":"+item.ID)
		}
		inputKey := strings.Join(keyParts, "|")
		if seen[inputKey] {
			continue
		}
		encodedInputs, displayInputs, err := imageInputs(e.media.OriginalURL, inputs, selected)
		if err != nil {
			return processed, err
		}
		executionID := uuid.New()
		command, err := e.db.Exec(ctx, `INSERT INTO processing_executions
(id, task_id, task_version, input_key, status, observed_at, queued_at)
VALUES ($1,$2,$3,$4,'queued',$5,now()) ON CONFLICT (task_id, task_version, input_key) DO NOTHING`, executionID, task.TaskID, task.TaskVersion, inputKey, anchor.CapturedAt)
		if err != nil {
			return processed, apperr.Wrap(apperr.KindInternal, "create processing execution", err)
		}
		if command.RowsAffected() == 0 {
			continue
		}

		if err := e.runExecution(ctx, executionID, task, encodedInputs, displayInputs, anchor.CapturedAt); err != nil {
			_, _ = e.db.Exec(ctx, `UPDATE processing_executions SET status='failed', error_message=$2, finished_at=now(), updated_at=now() WHERE id=$1`, executionID, apperr.MessageOf(err))
			if !errors.Is(err, errInvalidPhoto) {
				return processed, err
			}
		}
		processed++
	}
	return processed, nil
}

func (e *Engine) runExecution(ctx context.Context, executionID uuid.UUID, task executionCandidate, inputs, displayInputs json.RawMessage, observedAt time.Time) error {
	state, err := e.client.Submit(ctx, ExecuteRequest{RequestID: executionID.String(), ProcessorCode: task.ProcessorCode, ProcessorVersion: task.ProcessorVersion, Inputs: inputs, Parameters: task.Config, OutputUploads: map[string]string{}})
	if err != nil {
		return err
	}
	_, err = e.db.Exec(ctx, `UPDATE processing_executions SET status='submitted', external_execution_id=$2, request_json=$3, started_at=now(), updated_at=now() WHERE id=$1`, executionID, state.ExecutionID, displayInputs)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "mark processing execution submitted", err)
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			state, err = e.client.Execution(ctx, state.ExecutionID)
			if err != nil {
				return err
			}
			if state.Status == "queued" || state.Status == "running" {
				continue
			}
			if state.Status == "failed" {
				if state.ErrorCode == "invalid_photo" {
					return apperr.Wrap(apperr.KindInvalidArgument, state.Error, errInvalidPhoto)
				}
				return apperr.New(apperr.KindDataSource, state.Error)
			}
			if state.Status != "success" {
				return apperr.New(apperr.KindDataSource, "unknown processor execution status")
			}
			if err := e.saveOutputs(ctx, executionID, task.TaskID, observedAt, state.Outputs); err != nil {
				return err
			}
			_, err = e.db.Exec(ctx, `UPDATE processing_executions SET status='success', response_json=$2, finished_at=now(), updated_at=now() WHERE id=$1`, executionID, state.Outputs)
			return err
		}
	}
}

func (e *Engine) saveOutputs(ctx context.Context, executionID, taskID uuid.UUID, fallbackTime time.Time, raw json.RawMessage) error {
	var outputs []processorOutput
	if err := json.Unmarshal(raw, &outputs); err != nil {
		return apperr.Wrap(apperr.KindInternal, "decode processor outputs", err)
	}
	for _, output := range outputs {
		observedAt := output.ObservedAt
		if observedAt == nil {
			observedAt = &fallbackTime
		}
		var numeric *float64
		record := json.RawMessage(`{}`)
		objectKey := ""
		switch output.Kind {
		case "metric":
			var value float64
			if err := json.Unmarshal(output.Value, &value); err != nil {
				return apperr.Wrap(apperr.KindInternal, "decode metric output", err)
			}
			numeric = &value
		case "record":
			record = output.Value
		case "artifact":
			objectKey = fmt.Sprintf("processing/%s/%s/%s", taskID, executionID, output.Code)
			if strings.Contains(output.ContentType, "png") {
				objectKey += ".png"
			}
			if err := e.copyArtifact(ctx, output.URL, objectKey, output.ContentType); err != nil {
				return err
			}
		default:
			return apperr.New(apperr.KindInvalidArgument, "unsupported processor output kind")
		}
		_, err := e.db.Exec(ctx, `INSERT INTO processing_results
(id, execution_id, output_code, kind, observed_at, numeric_value, unit, record_json, object_key, content_type)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,''),NULLIF($10,''))`, uuid.New(), executionID, output.Code, output.Kind, observedAt, numeric, output.Unit, record, objectKey, output.ContentType)
		if err != nil {
			return apperr.Wrap(apperr.KindInternal, "save processing output", err)
		}
	}
	return nil
}

func (e *Engine) copyArtifact(ctx context.Context, sourceURL, objectKey, contentType string) error {
	url := e.client.ResolveURL(sourceURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "create artifact request", err)
	}
	resp, err := e.http.Do(req)
	if err != nil {
		return apperr.Wrap(apperr.KindDataSource, "download processor artifact", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return apperr.New(apperr.KindDataSource, "download processor artifact failed")
	}
	if contentType == "" {
		contentType = resp.Header.Get("Content-Type")
	}
	return e.store.Put(ctx, objectstore.PutInput{ObjectKey: objectKey, ContentType: contentType, Body: io.LimitReader(resp.Body, 100<<20)})
}

func (e *Engine) taskInputs(ctx context.Context, taskID uuid.UUID, version int32) ([]TaskInput, error) {
	rows, err := e.db.Query(ctx, `SELECT slot_code, source_type, source_id, source_task_id, config_json FROM processing_task_inputs WHERE task_id=$1 AND task_version=$2 ORDER BY slot_code`, taskID, version)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list processing inputs", err)
	}
	defer rows.Close()
	result := []TaskInput{}
	for rows.Next() {
		var item TaskInput
		if err := rows.Scan(&item.SlotCode, &item.SourceType, &item.SourceID, &item.SourceTaskID, &item.Config); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func nearestMedia(items []media.Item, target time.Time, tolerance time.Duration) (media.Item, bool) {
	var best media.Item
	var bestDelta time.Duration
	first := sort.Search(len(items), func(i int) bool { return !items[i].CapturedAt.Before(target.Add(-tolerance)) })
	for _, item := range items[first:] {
		delta := item.CapturedAt.Sub(target)
		if delta > tolerance {
			break
		}
		if delta < 0 {
			delta = -delta
		}
		if delta > tolerance {
			continue
		}
		if best.ID == "" || delta < bestDelta {
			best, bestDelta = item, delta
		}
	}
	return best, best.ID != ""
}
