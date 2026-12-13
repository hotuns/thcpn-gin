package processing

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/media"
	"thcpn-gin/internal/permission"
)

type sampleRef struct {
	ID         string    `json:"id"`
	CapturedAt time.Time `json:"captured_at"`
}

func (h *Handler) ConfigurePreview(m *media.Service, secret string) {
	h.media = m
	h.previewSecret = []byte(secret)
}

// Only the ephemeral processor request gets signed originals. The persisted
// history uses the same previews that the user can already view.
func imageInputs(sign func(media.Item) (string, error), inputs []TaskInput, selected map[string]media.Item) (json.RawMessage, json.RawMessage, error) {
	type frame struct {
		Slot     string          `json:"slot_code"`
		Kind     string          `json:"kind"`
		URL      string          `json:"url"`
		At       time.Time       `json:"observed_at"`
		Metadata json.RawMessage `json:"metadata"`
	}
	frames := make([]frame, 0, len(inputs))
	for _, in := range inputs {
		item := selected[in.SlotCode]
		url, err := sign(item)
		if err != nil {
			return nil, nil, err
		}
		config := in.Config
		if len(config) == 0 || string(config) == "null" {
			config = json.RawMessage("{}")
		}
		frames = append(frames, frame{in.SlotCode, "media", url, item.CapturedAt, config})
	}
	raw, err := json.Marshal(frames)
	if err != nil {
		return nil, nil, err
	}
	for i := range frames {
		frames[i].URL = selected[frames[i].Slot].PreviewURL
	}
	display, err := json.Marshal(frames)
	return raw, display, err
}

// The name, description and processing start time are chosen after the preview.
// Everything affecting the calculation, including the selected frames, is signed.
func (h *Handler) previewToken(in CreateInput, samples map[string]sampleRef, until int64) string {
	mac := hmac.New(sha256.New, h.previewSecret)
	mac.Write([]byte("processing-preview-v1\x00"))
	if err := json.NewEncoder(mac).Encode([]any{until, in.WorkspaceID, in.ActorID, in.TargetType, in.TargetID, in.PlanID, in.PlanVersion, in.ProcessorCode, in.ProcessorVersion, in.Config, in.Inputs, samples}); err != nil {
		return ""
	}
	return strconv.FormatInt(until, 10) + "." + hex.EncodeToString(mac.Sum(nil))
}

func (h *Handler) verifyPreview(in CreateInput, samples map[string]sampleRef, token string) bool {
	exp, _, ok := strings.Cut(token, ".")
	until, err := strconv.ParseInt(exp, 10, 64)
	return ok && err == nil && len(h.previewSecret) > 0 && until > time.Now().Unix() && hmac.Equal([]byte(token), []byte(h.previewToken(in, samples, until)))
}

func validateSamples(in CreateInput, samples map[string]sampleRef) error {
	if len(samples) != len(in.Inputs) || len(samples) == 0 {
		return apperr.New(apperr.KindInvalidArgument, "请选择一组试算照片")
	}
	var first time.Time
	seen := map[uuid.UUID]bool{}
	for _, slot := range in.Inputs {
		sample := samples[slot.SlotCode]
		if slot.SourceType != "data_stream" || slot.SourceID == nil || slot.SourceTaskID != nil || sample.ID == "" || sample.CapturedAt.IsZero() {
			return apperr.New(apperr.KindInvalidArgument, "试算需要有效的图片来源和采集时间")
		}
		if seen[*slot.SourceID] {
			return apperr.New(apperr.KindInvalidArgument, "红光和近红外需要选择不同的图片来源")
		}
		seen[*slot.SourceID] = true
		if first.IsZero() {
			first = sample.CapturedAt
		}
		if sample.CapturedAt.Sub(first).Abs() > 2*time.Minute {
			return apperr.New(apperr.KindInvalidArgument, "红光和近红外采集时间相差不能超过 120 秒")
		}
	}
	return nil
}

func (h *Handler) previewTask(c *gin.Context, in CreateInput, samples map[string]sampleRef) {
	ctx := c.Request.Context()
	if err := validateSamples(in, samples); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	var plan Plan
	var manifest struct {
		Required string `json:"required_capability"`
	}
	if json.Unmarshal(in.PlanSnapshot, &plan) != nil || json.Unmarshal(plan.Manifest, &manifest) != nil || h.media == nil || len(h.previewSecret) == 0 {
		httpx.WriteAppError(c, apperr.New(apperr.KindInternal, "invalid preview configuration"))
		return
	}
	if err := h.service.validateTarget(ctx, in.WorkspaceID, in.TargetType, in.TargetID); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if err := h.service.validateInputCapabilities(ctx, in.WorkspaceID, in.Inputs, manifest.Required); err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	selected := make(map[string]media.Item)
	for _, slot := range in.Inputs {
		decision, err := h.checker.Can(ctx, permission.Actor{UserID: in.ActorID}, "media.archive_view", permission.ResourceRef{Type: "data_stream", ID: *slot.SourceID})
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		if !decision.Allowed {
			httpx.WriteAppError(c, apperr.New(apperr.KindPermissionDenied, "无权查看该图片来源"))
			return
		}
		sample := samples[slot.SlotCode]
		item, err := resolveSample(ctx, h.media.List, *slot.SourceID, sample)
		if err != nil {
			httpx.WriteAppError(c, err)
			return
		}
		selected[slot.SlotCode] = item
	}
	raw, _, err := imageInputs(h.media.OriginalURL, in.Inputs, selected)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	var state ExecutionState
	client := *h.service.client
	client.http = &http.Client{Timeout: 150 * time.Second}
	err = client.do(ctx, http.MethodPost, "/v1/preview", ExecuteRequest{RequestID: uuid.NewString(), ProcessorCode: in.ProcessorCode, ProcessorVersion: in.ProcessorVersion, Inputs: raw, Parameters: in.Config, OutputUploads: map[string]string{}}, &state)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if state.Status != "success" || len(state.Outputs) == 0 {
		msg := "原图读取或处理失败，请检查图片来源后重试"
		if state.ErrorCode == "invalid_photo" {
			msg = state.Error
		}
		httpx.WriteAppError(c, apperr.New(apperr.KindInvalidArgument, msg))
		return
	}
	token := h.previewToken(in, samples, time.Now().Add(30*time.Minute).Unix())
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"outputs": state.Outputs, "preview_token": token})
}

func resolveSample(ctx context.Context, list func(context.Context, media.QueryInput) (media.ListResult, error), stream uuid.UUID, sample sampleRef) (media.Item, error) {
	for page := 1; ; page++ {
		result, err := list(ctx, media.QueryInput{DataStreamID: &stream, MediaType: "image", StartTime: sample.CapturedAt.Add(-time.Second), EndTime: sample.CapturedAt.Add(time.Second), Page: page, AllowUnassigned: true})
		if err != nil {
			return media.Item{}, err
		}
		for _, item := range result.Items {
			if item.DataStreamID == stream && item.ID == sample.ID && item.CapturedAt.Equal(sample.CapturedAt) {
				return item, nil
			}
		}
		if len(result.Items) == 0 || result.PageSize <= 0 || page*result.PageSize >= result.Total {
			break
		}
	}
	return media.Item{}, apperr.New(apperr.KindInvalidArgument, "试算照片已不可用，请重新选择")
}
