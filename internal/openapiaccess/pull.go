package openapiaccess

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/telemetry"
)

const maxPullStreams = 64

type pullCursor struct {
	Incremental      bool
	Overlap          int
	Floor            time.Time
	Key              uuid.UUID
	Device           uuid.UUID
	Streams          []uuid.UUID
	Start, End, From time.Time
	Skip, Size       int
}

type reading struct {
	telemetry.Point
	Stream   uuid.UUID `json:"data_stream_id"`
	Sequence int       `json:"sequence"`
}
type pullPage struct {
	Device uuid.UUID `json:"device_id"`
	Start  time.Time `json:"start_time"`
	End    time.Time `json:"end_time"`
	Items  []reading `json:"items"`
	More   bool      `json:"has_more"`
	Cursor string    `json:"next_cursor,omitempty"`
}

func (h *Handler) sign(data string) string {
	m := hmac.New(sha256.New, []byte(h.cursorSecret))
	m.Write([]byte("ieswatch:pull:v1:" + data))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}
func (h *Handler) encode(cur pullCursor) string {
	b, _ := json.Marshal(cur)
	payload := base64.RawURLEncoding.EncodeToString(b)
	return payload + "." + h.sign(payload)
}
func (h *Handler) decode(raw string, key, id uuid.UUID) (pullCursor, error) {
	var cur pullCursor
	bad := apperr.New(apperr.KindInvalidArgument, "无效的同步游标，请使用同一设备和密钥重新拉取")
	payload, sig, ok := strings.Cut(raw, ".")
	if !ok || len(raw) > 6144 || !hmac.Equal([]byte(sig), []byte(h.sign(payload))) {
		return cur, bad
	}
	b, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil || json.Unmarshal(b, &cur) != nil || cur.Key != key || cur.Device != id {
		return cur, bad
	}
	return cur, nil
}

func intParam(c *gin.Context, name string, fallback, lo, hi int) (int, error) {
	raw, ok := c.GetQuery(name)
	if !ok {
		return fallback, nil
	}
	n, e := strconv.Atoi(raw)
	if e != nil || n < lo || n > hi {
		return 0, apperr.New(apperr.KindInvalidArgument, name+" 必须为 "+strconv.Itoa(lo)+"–"+strconv.Itoa(hi)+" 的整数")
	}
	return n, nil
}
func (h *Handler) selectStreams(c *gin.Context, key APIKey, id uuid.UUID) ([]uuid.UUID, error) {
	list, err := h.service.ListDataStreams(c.Request.Context(), key.WorkspaceID, id)
	if err != nil {
		return nil, err
	}
	available := map[uuid.UUID]bool{}
	for _, s := range list {
		if s.Type == "telemetry" {
			available[s.ID] = true
		}
	}
	ids := []uuid.UUID{}
	if raw, ok := c.GetQuery("data_stream_ids"); ok {
		for _, part := range strings.Split(raw, ",") {
			sid, e := uuid.Parse(strings.TrimSpace(part))
			if e != nil || !available[sid] {
				return nil, apperr.New(apperr.KindInvalidArgument, "请指定本设备已启用且不重复的数值数据流 ID")
			}
			ids = append(ids, sid)
			delete(available, sid)
		}
	} else {
		for sid := range available {
			ids = append(ids, sid)
		}
	}
	if len(ids) == 0 {
		return nil, apperr.New(apperr.KindInvalidArgument, "没有可查询的数值数据流，请检查设备类型和指标配置")
	}
	if len(ids) > maxPullStreams {
		return nil, apperr.New(apperr.KindInvalidArgument, "每次最多查询 64 个数据流，请用 data_stream_ids 分组读取")
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i].String() < ids[j].String() })
	return ids, nil
}
func (h *Handler) RawTelemetry(c *gin.Context) {
	h.pull(c, false)
}
func (h *Handler) Incremental(c *gin.Context) {
	h.pull(c, true)
}
func (h *Handler) pull(c *gin.Context, incremental bool) {
	key, id, ok := h.openDevice(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	maxPage := min(5000, h.telemetry.QueryLimits(ctx).MaxPoints)
	cur := pullCursor{Key: key.ID, Device: id, Incremental: incremental}
	var err error
	if raw, has := c.GetQuery("cursor"); has {
		if len(c.Request.URL.Query()) != 1 {
			httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "续传时只需传 cursor"))
			return
		}
		cur, err = h.decode(raw, key.ID, id)
		if err == nil && cur.Incremental != incremental {
			err = apperr.New(apperr.KindInvalidArgument, "游标不属于当前接口")
		}
		if err == nil && incremental && cur.From.Equal(cur.End) {
			cur.Start = cur.End.Add(-time.Duration(cur.Overlap) * time.Second)
			if cur.Start.Before(cur.Floor) {
				cur.Start = cur.Floor
			}
			cur.From = cur.Start
			cur.End = time.Now().UTC()
		}
	} else {
		cur.Start, ok = parseRequiredTime(c, "start_time")
		if !ok {
			return
		}
		cur.Floor = cur.Start
		if incremental {
			if c.Query("end_time") != "" {
				httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "增量同步由服务端固定截止时间，无需 end_time"))
				return
			}
			cur.End = time.Now().UTC()
			cur.Overlap, err = intParam(c, "overlap_seconds", 86400, 0, 604800)
			if err != nil {
				httpx.WriteAppError(c, err)
				return
			}
		} else {
			cur.End, ok = parseRequiredTime(c, "end_time")
			if !ok {
				return
			}
		}
		cur.From = cur.Start
		cur.Size, err = intParam(c, "page_size", min(1000, maxPage), 1, maxPage)
		if err == nil {
			cur.Streams, err = h.selectStreams(c, key, id)
		}
	}
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if !cur.From.Before(cur.End) || cur.Size > maxPage {
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, "请检查起止时间和分页大小"))
		return
	}
	// Raw queries validate the entire explicit range. Incremental catch-up
	// retains the round's fixed End in the cursor and emits bounded windows:
	// after a long outage a checkpoint must still be usable without gaps.
	if incremental {
		span := time.Duration(h.telemetry.QueryLimits(ctx).MaxHistoryDays) * 24 * time.Hour
		if cur.From.Sub(cur.Start) >= span {
			cur.Start = cur.From
		}
		if end := cur.Start.Add(span); end.Before(cur.End) {
			window := cur
			window.End = end
			page, e := h.page(ctx, &window)
			if e != nil {
				httpx.WriteAppError(c, e)
				return
			}
			window.End = cur.End
			page.More = true
			page.Cursor = h.encode(window)
			c.JSON(http.StatusOK, page)
			return
		}
	}
	if _, err = telemetry.ResultLimits(ctx, h.telemetry.QueryLimits(ctx), cur.Start, cur.End, nil); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	page, err := h.page(ctx, &cur)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

// queryWindow only accepts proven complete intervals. Upstreams may return
// newest-first, discard null rows or count rows instead of points. Never
// advance a watermark from the last point of an incomplete result.
func (h *Handler) queryWindow(ctx context.Context, id uuid.UUID, streams []uuid.UUID, start, end time.Time, reverse bool) (time.Time, time.Time, []reading, error) {
	limit := min(5000, h.telemetry.QueryLimits(ctx).MaxPoints)
	for attempt := 0; attempt < 32; attempt++ {
		if err := ctx.Err(); err != nil {
			return start, end, nil, err
		}
		res, err := h.telemetry.Query(ctx, telemetry.QueryInput{DeviceID: &id, DataStreamIDs: streams, StartTime: start, EndTime: end, Limit: limit})
		if err != nil {
			return start, end, nil, err
		}
		truncated := false
		var items []reading
		for _, s := range res.Series {
			if s.Error != "" {
				return start, end, nil, apperr.New(apperr.KindDataSource, "指标读取失败，请重试本页（"+s.DataStreamID.String()+"）")
			}
			if s.Truncated || s.Sampled {
				truncated = true
				break
			}
			for _, p := range s.Points {
				if !p.Timestamp.Before(start) && p.Timestamp.Before(end) {
					items = append(items, reading{Point: p, Stream: s.DataStreamID})
				}
			}
		}
		if !truncated {
			sort.SliceStable(items, func(i, j int) bool {
				a, b := items[i], items[j]
				if !a.Timestamp.Equal(b.Timestamp) {
					return a.Timestamp.Before(b.Timestamp)
				}
				if a.Stream != b.Stream {
					return a.Stream.String() < b.Stream.String()
				}
				if a.Value != b.Value {
					return a.Value < b.Value
				}
				return a.Quality < b.Quality
			})
			for i := 1; i < len(items); i++ {
				if items[i].Timestamp.Equal(items[i-1].Timestamp) && items[i].Stream == items[i-1].Stream {
					items[i].Sequence = items[i-1].Sequence + 1
				}
			}
			return start, end, items, nil
		}
		mid := start.Add(end.Sub(start) / 2)
		if !mid.After(start) || !mid.Before(end) {
			break
		}
		if reverse {
			start = mid
		} else {
			end = mid
		}
	}
	return start, end, nil, apperr.New(apperr.KindDataSource, "无法确认数据完整性，请缩短查询范围或联系管理员检查数据源条数上限")
}

func (h *Handler) page(ctx context.Context, cur *pullCursor) (pullPage, error) {
	page := pullPage{Device: cur.Device, Start: cur.Start, End: cur.End, Items: []reading{}}
	for n := 0; n < 4 && cur.From.Before(cur.End); n++ {
		end := cur.From.Add(24 * time.Hour)
		if cur.End.Before(end) {
			end = cur.End
		}
		_, until, items, err := h.queryWindow(ctx, cur.Device, cur.Streams, cur.From, end, false)
		if err != nil {
			return page, err
		}
		skip := cur.Skip
		if skip > len(items) || skip > 0 && !items[skip-1].Timestamp.Equal(cur.From) {
			return page, apperr.New(apperr.KindConflict, "分页边界的数据发生变化，请重新拉取该时间段")
		}
		take := min(len(items), skip+cur.Size-len(page.Items))
		page.Items = append(page.Items, items[skip:take]...)
		if take < len(items) {
			cur.From = items[take].Timestamp
			cur.Skip = take - sort.Search(take, func(i int) bool { return !items[i].Timestamp.Before(cur.From) })
			break
		}
		cur.From = until
		cur.Skip = 0
		if len(page.Items) == cur.Size {
			break
		}
	}
	page.More = cur.From.Before(cur.End)
	if page.More || cur.Incremental {
		page.Cursor = h.encode(*cur)
	}
	return page, nil
}

// Latest searches backwards separately for each still-missing channel. A
// high-frequency channel cannot hide a less frequently reported measurement.
func (h *Handler) Latest(c *gin.Context) {
	key, id, ok := h.openDevice(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	days := min(366, h.telemetry.QueryLimits(ctx).MaxHistoryDays)
	hours, err := intParam(c, "lookback_hours", min(720, days*24), 1, days*24)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	ids, err := h.selectStreams(c, key, id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	end := time.Now().UTC()
	start := end.Add(-time.Duration(hours) * time.Hour)
	if h.service.billing != nil {
		rights, e := h.service.billing.Effective(ctx, key.WorkspaceID)
		if e != nil {
			httpx.WriteAppError(c, e)
			return
		}
		if d := rights["history_days"]; d > 0 && hours >= 24*d {
			start = end.AddDate(0, 0, -d).Add(time.Minute)
		}
	}
	latest := map[uuid.UUID]reading{}
	missing := append([]uuid.UUID{}, ids...)
	span := 6 * time.Hour
	for until := end; len(missing) > 0 && until.After(start); {
		from := until.Add(-span)
		if from.Before(start) {
			from = start
		}
		from, _, points, e := h.queryWindow(ctx, id, missing, from, until, true)
		if e != nil {
			httpx.WriteAppError(c, e)
			return
		}
		for _, pt := range points {
			latest[pt.Stream] = pt
		}
		missing = missing[:0]
		for _, sid := range ids {
			if _, ok := latest[sid]; !ok {
				missing = append(missing, sid)
			}
		}
		until = from
		span = min(30*24*time.Hour, span*4)
	}
	items := []reading{}
	for _, sid := range ids {
		if v, ok := latest[sid]; ok {
			items = append(items, v)
		}
	}
	c.JSON(http.StatusOK, gin.H{"device_id": id, "start_time": start, "end_time": end, "items": items, "missing_stream_ids": missing})
}
