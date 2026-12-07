package datasource

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/httpx"
	"thcpn-gin/internal/tibiot"
)

type simReader interface {
	Ready() bool
	Query(context.Context, string, string, string) (tibiot.Result, error)
}

func (h *Handler) SetSIMAccount(load tibiot.Credentials) { h.sim = tibiot.New(load) }

func (h *Handler) AdminSIMUsage(c *gin.Context) {
	id, ok := parseUUIDParam(c, "device_id")
	if !ok {
		return
	}
	c.Header("Cache-Control", "no-store")
	fail := func(kind apperr.Kind, msg string) {
		httpx.WriteAppError(c, &apperr.Error{Kind: kind, Message: msg, Details: map[string]any{"sim_message": msg}})
	}
	view, date := c.DefaultQuery("view", "overview"), c.Query("date")
	switch view {
	case "overview", "history":
	case "day":
		day, err := time.ParseInLocation(time.DateOnly, date, tibiot.Beijing)
		today, _ := time.ParseInLocation(time.DateOnly, time.Now().In(tibiot.Beijing).Format(time.DateOnly), tibiot.Beijing)
		if err != nil || !day.Before(today) || day.Before(today.AddDate(0, 0, -30)) {
			fail(apperr.KindInvalidArgument, "仅可查询北京时间昨天起往前 30 天的单日流量")
			return
		}
	default:
		fail(apperr.KindInvalidArgument, "无效的物联卡查询类型")
		return
	}
	ctx := c.Request.Context()
	asset, err := device.NewService(h.service.DB).GetAsset(ctx, id)
	if err != nil {
		httpx.WriteAppError(c, err)
		return
	}
	if h.sim == nil || !h.sim.Ready() {
		fail(apperr.KindConflict, "尚未配置 TiBiot 物联卡账号，请联系系统管理员")
		return
	}
	var iccid string
	source := "manual"
	if asset.ICCID != nil {
		iccid = *asset.ICCID
	}
	if asset.SourceFamily == "lorawan_v2" {
		raw, e := h.service.LoRaWAN.ReadLatestGatewayInfo(ctx, id)
		if e != nil {
			fail(apperr.KindDataSource, "无法核对网关最新上报的 ICCID，请稍后重试")
			return
		}
		var info struct {
			ICCID string `json:"iccid"`
		}
		if json.Unmarshal(raw, &info) == nil {
			if v, e := device.NormalizeICCID(info.ICCID); e == nil && v != "" {
				iccid = v
				source = "reported"
			}
		}
	}
	iccid, err = device.NormalizeICCID(iccid)
	if err != nil || iccid == "" {
		fail(apperr.KindConflict, "设备尚无有效 ICCID，请先登记物联卡")
		return
	}
	result, err := h.sim.Query(ctx, iccid, view, date)
	if err == tibiot.ErrNotConfigured {
		fail(apperr.KindConflict, err.Error())
		return
	}
	if err != nil {
		fail(apperr.KindDataSource, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{"iccid": iccid, "source": source, "usage": result, "queried_at": time.Now().UTC()})
}
