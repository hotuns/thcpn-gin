package lorawanv2

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"thcpn-gin/internal/apperr"
	platform "thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/standardmetric"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	loraWANV2MaxPageSize      = 50
	loraWANV2MaxResponseBytes = 32 << 20
)

var ErrLoRaWANV2SensorConfigNotFound = errors.New("lorawan_v2 sensor configuration not found")
var errLoRaWANV2GatewayNotFound = errors.New("lorawan_v2 gateway not found")

type loraWANV2Secret struct {
	BaseURL  string `json:"base_url"`
	Username string `json:"username"`
	Password string `json:"password"`
}
type LoraWANV2Client struct {
	BaseURL  *url.URL
	username string
	password string
	Client   *http.Client
}
type loraWANV2Envelope struct {
	Success      bool            `json:"success"`
	ErrorCode    string          `json:"error_code"`
	ErrorMessage string          `json:"error_message"`
	Payload      json.RawMessage `json:"payload"`
}
type loraWANV2Pagination struct {
	CurrentPage int `json:"current_page"`
	PageSize    int `json:"page_size"`
	TotalPage   int `json:"total_page"`
	TotalCount  int `json:"total_count"`
}
type LoRaWANV2Gateway struct {
	SN        string     `json:"sn"`
	NodeCount int        `json:"node_count"`
	CreatedAt *time.Time `json:"created_at,omitempty"`
	UpdatedAt *time.Time `json:"updated_at,omitempty"`
}
type LoRaWANV2GatewayRef struct {
	DeviceID     uuid.UUID `json:"device_id"`
	DataSourceID uuid.UUID `json:"data_source_id"`
	GatewaySN    string    `json:"gateway_sn"`
	Status       string    `json:"status"`
	SyncedAt     time.Time `json:"synced_at"`
}
type LoRaWANV2GatewaySyncResult struct {
	Device      platform.SyncedDevice        `json:"device"`
	SourceRef   LoRaWANV2GatewayRef          `json:"source_ref"`
	Gateway     LoRaWANV2Gateway             `json:"gateway"`
	DataStreams []platform.SyncedDataStream  `json:"data_streams"`
	Bindings    []platform.DataStreamBinding `json:"bindings"`
}
type LoRaWANV2SyncFailure struct {
	GatewaySN string `json:"gateway_sn"`
	Error     string `json:"error"`
}
type LoRaWANV2AllGatewaysSyncResult struct {
	DataSourceID uuid.UUID              `json:"data_source_id"`
	Total        int                    `json:"total"`
	Synced       int                    `json:"synced"`
	Created      int                    `json:"created"`
	Updated      int                    `json:"updated"`
	Failed       int                    `json:"failed"`
	Failures     []LoRaWANV2SyncFailure `json:"failures,omitempty"`
}
type LoRaWANV2CreateGatewayResult struct {
	ConfigError    string                      `json:"default_config_error,omitempty"`
	Gateway        LoRaWANV2Gateway            `json:"gateway"`
	Sync           *LoRaWANV2GatewaySyncResult `json:"sync,omitempty"`
	CatalogWarning string                      `json:"catalog_warning,omitempty"`
}
type SyncLoRaWANV2GatewayInput struct {
	DataSourceID uuid.UUID
	GatewaySN    string
	ActorUserID  uuid.UUID
}
type SyncAllLoRaWANV2GatewaysInput struct {
	DataSourceID uuid.UUID
	ActorUserID  uuid.UUID
}
type loraWANV2TelemetryConfig struct {
	GatewaySN string `json:"gateway_sn"`
	NodeIndex *int   `json:"node_index,omitempty"`
	Metric    string `json:"metric"`
}
type loraWANV2Record struct {
	Timestamp time.Time
	Values    map[string]json.RawMessage
}
type loraWANV2StreamSpec struct {
	StandardCode  string
	Code          string
	Name          string
	Unit          string
	AdapterConfig json.RawMessage
	ConfigHash    string
}

var loraWANV2NodeDiagnosticMetrics = map[string]string{
	"battery":      "V",
	"rssi":         "dBm",
	"sd_card_rate": "%",
	"snr":          "dB",
}
var loraWANV2MetricNames = map[string]string{
	"altitude":     "海拔",
	"battery":      "电池电压",
	"cell":         "4G 信号质量",
	"latitude":     "纬度",
	"longitude":    "经度",
	"rssi":         "接收信号强度",
	"sd_card_rate": "SD 卡使用率",
	"snr":          "信噪比",
}
var loraWANV2GatewayMetricUnits = map[string]string{
	"altitude":  "m",
	"battery":   "V",
	"cell":      "CSQ",
	"latitude":  "°",
	"longitude": "°",
}

func newLoRaWANV2Client(ctx context.Context, resolver platform.SecretResolver, source platform.DataSource) (*LoraWANV2Client, error) {
	if source.Type != "http_api" {
		return nil, apperr.New(apperr.KindDataSource, "lorawan_v2 requires http_api data source type")
	}
	if resolver == nil {
		resolver = platform.EnvSecretResolver{}
	}
	raw, err := resolver.Resolve(ctx, source.DsnSecretRef)
	if err != nil {
		return nil, err
	}
	var secret loraWANV2Secret
	if err := json.Unmarshal([]byte(raw), &secret); err != nil {
		return nil, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 secret")
	}
	endpoint, err := url.Parse(strings.TrimSpace(secret.BaseURL))
	if err != nil || endpoint.Scheme == "" || endpoint.Host == "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return nil, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 base_url")
	}
	if strings.TrimSpace(secret.Username) == "" || secret.Password == "" {
		return nil, apperr.New(apperr.KindDataSource, "lorawan_v2 basic authentication is not configured")
	}
	endpoint.RawQuery, endpoint.Fragment = "", ""
	return &LoraWANV2Client{BaseURL: endpoint, username: secret.Username, password: secret.Password, Client: platform.HttpAPIClient}, nil
}
func (c *LoraWANV2Client) Request(ctx context.Context, method, requestPath string, query url.Values, body any) (json.RawMessage, error) {
	endpoint := *c.BaseURL
	endpoint.Path = strings.TrimRight(c.BaseURL.Path, "/") + "/" + strings.TrimLeft(requestPath, "/")
	endpoint.RawQuery = query.Encode()
	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "marshal lorawan_v2 request", err)
		}
		reader = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint.String(), reader)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "create lorawan_v2 request", err)
	}
	req.SetBasicAuth(c.username, c.password)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	response, err := c.Client.Do(req)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "request lorawan_v2", err)
	}
	defer response.Body.Close()
	if response.StatusCode >= 300 && response.StatusCode != http.StatusNotFound {
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return nil, statusError(response.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(response.Body, loraWANV2MaxResponseBytes+1))
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "read lorawan_v2 response", err)
	}
	if len(raw) > loraWANV2MaxResponseBytes {
		return nil, apperr.New(apperr.KindDataSource, "lorawan_v2 response is too large")
	}
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		var envelope loraWANV2Envelope
		if response.StatusCode == http.StatusNotFound && strings.Contains(requestPath, "/time_config") && json.Unmarshal(raw, &envelope) != nil {
			return nil, apperr.New(apperr.KindDataSource, "上游尚未开放节点时间配置读取接口，请升级 LoRaWAN V2 服务并注册时间配置 GET 路由")
		}
		if response.StatusCode == http.StatusNotFound && json.Unmarshal(raw, &envelope) == nil && !envelope.Success {
			switch envelope.ErrorCode {
			case "0x10012302":
				if strings.HasSuffix(requestPath, "/statistics") {
					return nil, apperr.Wrap(apperr.KindDataSource, "lorawan_v2 statistics position not found", errStatisticsPositionNotFound)
				}
			case "0x10011307":
				return nil, apperr.Wrap(apperr.KindDataSource, "lorawan_v2 returned non-success status", ErrLoRaWANV2SensorConfigNotFound)
			case "0x10010201":
				return nil, apperr.Wrap(apperr.KindDataSource, "lorawan_v2 returned non-success status", errLoRaWANV2GatewayNotFound)
			}
		}
		return nil, statusError(response.StatusCode)
	}
	var envelope loraWANV2Envelope
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 response")
	}
	if !envelope.Success {
		return nil, apperr.New(apperr.KindDataSource, "lorawan_v2 request failed")
	}
	return append(json.RawMessage(nil), envelope.Payload...), nil
}
func (c *LoraWANV2Client) listGateways(ctx context.Context, page, pageSize int) ([]LoRaWANV2Gateway, loraWANV2Pagination, error) {
	payload, err := c.Request(ctx, http.MethodGet, "/devices", LoraWANV2PageQuery(page, pageSize), nil)
	if err != nil {
		return nil, loraWANV2Pagination{}, err
	}
	var result struct {
		Data       []LoRaWANV2Gateway  `json:"data"`
		Pagination loraWANV2Pagination `json:"pagination"`
	}
	if err := json.Unmarshal(payload, &result); err != nil {
		return nil, loraWANV2Pagination{}, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 gateway list")
	}
	return result.Data, result.Pagination, nil
}
func (c *LoraWANV2Client) getGateway(ctx context.Context, sn string) (LoRaWANV2Gateway, error) {
	payload, err := c.Request(ctx, http.MethodGet, "/device/"+url.PathEscape(sn), url.Values{}, nil)
	if err != nil {
		return LoRaWANV2Gateway{}, err
	}
	var item LoRaWANV2Gateway
	if err := json.Unmarshal(payload, &item); err != nil {
		return item, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 gateway")
	}
	return item, nil
}
func (c *LoraWANV2Client) scanRecords(ctx context.Context, cfg loraWANV2TelemetryConfig, start, end time.Time, limit int, visit func(loraWANV2Record)) (int, bool, error) {
	path := "/device/" + url.PathEscape(cfg.GatewaySN) + "/infos"
	if cfg.NodeIndex != nil {
		path = "/device/" + url.PathEscape(cfg.GatewaySN) + "/node/" + strconv.Itoa(*cfg.NodeIndex) + "/data"
	}
	count := 0
	var previousPage string
	for page := 1; ; page++ {
		if err := ctx.Err(); err != nil {
			return count, false, err
		}
		query := LoraWANV2PageQuery(page, loraWANV2MaxPageSize)
		query.Set("start_at", strconv.FormatInt(start.UTC().Unix(), 10))
		query.Set("end_at", strconv.FormatInt(end.UTC().Unix(), 10))
		payload, err := c.readHistoryPage(ctx, path, query, cfg)
		if err != nil {
			return count, false, err
		}
		var result struct {
			Data       []map[string]json.RawMessage `json:"data"`
			Pagination loraWANV2Pagination          `json:"pagination"`
		}
		if err := json.Unmarshal(payload, &result); err != nil {
			return count, false, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 data response")
		}
		if result.Pagination.CurrentPage != 0 && result.Pagination.CurrentPage != page {
			return count, false, apperr.New(apperr.KindDataSource, "lorawan_v2 returned an unexpected page")
		}
		pageData, _ := json.Marshal(result.Data)
		if len(result.Data) > 0 && string(pageData) == previousPage {
			return count, false, apperr.New(apperr.KindDataSource, "lorawan_v2 pagination did not advance")
		}
		previousPage = string(pageData)
		for _, raw := range result.Data {
			if limit > 0 && count >= limit {
				return count, false, nil
			}
			ts, err := loraWANV2Timestamp(raw["ts"])
			if err != nil {
				return count, false, apperr.New(apperr.KindDataSource, "lorawan_v2 record has an invalid timestamp")
			}
			visit(loraWANV2Record{Timestamp: ts, Values: raw})
			count++
		}
		if (result.Pagination.TotalPage > 0 && page >= result.Pagination.TotalPage) || (result.Pagination.TotalPage == 0 && len(result.Data) < loraWANV2MaxPageSize) {
			return count, true, nil
		}
		if len(result.Data) == 0 {
			// The upstream counts matching MongoDB documents before serializing
			// them, but silently drops documents whose ts is not a BSON DateTime.
			// A finite page can therefore be empty even though a later page has
			// valid records. Continue within the advertised total_page boundary.
			continue
		}
		if limit > 0 && count >= limit {
			return count, false, nil
		}
	}
}
func (c *LoraWANV2Client) listRecords(ctx context.Context, cfg loraWANV2TelemetryConfig, start, end time.Time, limit int) ([]loraWANV2Record, bool, error) {
	if limit <= 0 {
		return nil, false, apperr.New(apperr.KindInvalidArgument, "limit must be greater than 0")
	}
	records := make([]loraWANV2Record, 0, min(limit, loraWANV2MaxPageSize))
	_, complete, err := c.scanRecords(ctx, cfg, start, end, limit, func(record loraWANV2Record) { records = append(records, record) })
	sort.SliceStable(records, func(i, j int) bool { return records[i].Timestamp.Before(records[j].Timestamp) })
	return records, complete, err
}
func LoraWANV2PageQuery(page, pageSize int) url.Values {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 10
	}
	if pageSize > loraWANV2MaxPageSize {
		pageSize = loraWANV2MaxPageSize
	}
	return url.Values{"page": {strconv.Itoa(page)}, "page_size": {strconv.Itoa(pageSize)}}
}
func loraWANV2Timestamp(raw json.RawMessage) (time.Time, error) {
	if len(raw) == 0 {
		return time.Time{}, errors.New("missing timestamp")
	}
	var number json.Number
	if json.Unmarshal(raw, &number) == nil {
		if value, err := number.Int64(); err == nil {
			if value > 100000000000 {
				return time.UnixMilli(value).UTC(), nil
			}
			return time.Unix(value, 0).UTC(), nil
		}
	}
	var value string
	if json.Unmarshal(raw, &value) == nil {
		if parsed, err := time.Parse(time.RFC3339Nano, value); err == nil {
			return parsed.UTC(), nil
		}
		if timestamp, err := strconv.ParseInt(value, 10, 64); err == nil {
			if timestamp > 100000000000 {
				return time.UnixMilli(timestamp).UTC(), nil
			}
			return time.Unix(timestamp, 0).UTC(), nil
		}
	}
	var extended struct {
		Date json.RawMessage `json:"$date"`
	}
	if json.Unmarshal(raw, &extended) == nil && len(extended.Date) > 0 {
		var date string
		if json.Unmarshal(extended.Date, &date) == nil {
			if parsed, err := time.Parse(time.RFC3339Nano, date); err == nil {
				return parsed.UTC(), nil
			}
		}
	}
	var mongo struct {
		Date struct {
			NumberLong string `json:"$numberLong"`
		} `json:"$date"`
	}
	if json.Unmarshal(raw, &mongo) == nil && mongo.Date.NumberLong != "" {
		if millis, err := strconv.ParseInt(mongo.Date.NumberLong, 10, 64); err == nil {
			return time.UnixMilli(millis).UTC(), nil
		}
	}
	return time.Time{}, errors.New("invalid timestamp")
}
func loraWANV2Number(raw json.RawMessage) (float64, bool) {
	if strings.TrimSpace(string(raw)) == "null" {
		return 0, false
	}
	var value float64
	if json.Unmarshal(raw, &value) == nil && !math.IsNaN(value) && !math.IsInf(value, 0) {
		return value, true
	}
	return 0, false
}
func (s *Service) loadLoRaWANV2DataSource(ctx context.Context, id uuid.UUID) (sqlc.DataSource, error) {
	if id == uuid.Nil {
		return sqlc.DataSource{}, apperr.New(apperr.KindInvalidArgument, "data source id is required")
	}
	source, err := s.Queries.GetDataSource(ctx, id)
	if err != nil {
		return sqlc.DataSource{}, platform.MapNotFoundOrInternal(err, "data source not found")
	}
	if source.Type != "http_api" || source.SourceFamily == nil || *source.SourceFamily != platform.SourceFamilyLoRaWANV2 {
		return sqlc.DataSource{}, apperr.New(apperr.KindInvalidArgument, "lorawan_v2 http_api data source is required")
	}
	if source.Status != "active" {
		return sqlc.DataSource{}, apperr.New(apperr.KindDataSource, "data source is not active")
	}
	return source, nil
}
func (s *Service) LoRaWANV2Health(ctx context.Context, dataSourceID uuid.UUID) (json.RawMessage, error) {
	source, err := s.loadLoRaWANV2DataSource(ctx, dataSourceID)
	if err != nil {
		return nil, err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return nil, err
	}
	ping, err := client.Request(ctx, http.MethodGet, "/ping", url.Values{}, nil)
	if err != nil {
		return nil, err
	}
	_, _, err = client.listGateways(ctx, 1, 1)
	if err != nil {
		return nil, err
	}
	return ping, nil
}
func (s *Service) LoRaWANV2Request(ctx context.Context, dataSourceID uuid.UUID, method, requestPath string, query url.Values, body any) (json.RawMessage, error) {
	source, err := s.loadLoRaWANV2DataSource(ctx, dataSourceID)
	if err != nil {
		return nil, err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return nil, err
	}
	return client.Request(ctx, method, requestPath, query, body)
}
func (s *Service) ListLoRaWANV2Gateways(ctx context.Context, dataSourceID uuid.UUID, page, pageSize int) (json.RawMessage, error) {
	return s.LoRaWANV2Request(ctx, dataSourceID, http.MethodGet, "/devices", LoraWANV2PageQuery(page, pageSize), nil)
}
func (s *Service) CreateLoRaWANV2Gateway(ctx context.Context, dataSourceID uuid.UUID, sn string, _ int, actorID uuid.UUID) (LoRaWANV2CreateGatewayResult, error) {
	return s.RegisterGateway(ctx, dataSourceID, sn, actorID, "", platform.Registration{})
}
func (s *Service) RegisterGateway(ctx context.Context, dataSourceID uuid.UUID, sn string, actorID uuid.UUID, name string, profile platform.Registration) (LoRaWANV2CreateGatewayResult, error) {
	if err := profile.Validate(ctx, s.DB, "lorawan_v2"); err != nil {
		return LoRaWANV2CreateGatewayResult{}, err
	}
	name = strings.TrimSpace(name)
	if len([]rune(name)) > 255 {
		return LoRaWANV2CreateGatewayResult{}, apperr.New(apperr.KindInvalidArgument, "网关名称最多 255 个字符")
	}
	if actorID == uuid.Nil || strings.TrimSpace(sn) == "" {
		return LoRaWANV2CreateGatewayResult{}, apperr.New(apperr.KindInvalidArgument, "gateway sn, node_count and actor are required")
	}
	source, err := s.loadLoRaWANV2DataSource(ctx, dataSourceID)
	if err != nil {
		return LoRaWANV2CreateGatewayResult{}, err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return LoRaWANV2CreateGatewayResult{}, err
	}
	sn = strings.TrimSpace(sn)
	unlock, err := s.LockSourceSync(ctx, source.ID.String()+"/lorawan_v2/"+sn)
	if err != nil {
		return LoRaWANV2CreateGatewayResult{}, err
	}
	defer unlock()
	gateway, err := client.getGateway(ctx, sn)
	created := false
	if errors.Is(err, errLoRaWANV2GatewayNotFound) {
		payload, createErr := client.Request(ctx, http.MethodPost, "/device", url.Values{}, map[string]any{"sn": sn, "node_count": 254})
		if createErr != nil {
			return LoRaWANV2CreateGatewayResult{}, createErr
		}
		if err := json.Unmarshal(payload, &gateway); err != nil {
			return LoRaWANV2CreateGatewayResult{}, apperr.New(apperr.KindDataSource, "invalid created lorawan_v2 gateway")
		}
		created = true
	} else if err != nil {
		return LoRaWANV2CreateGatewayResult{}, err

	}
	result := LoRaWANV2CreateGatewayResult{Gateway: gateway}
	specs, catalogErr := loraWANV2DiscoverStreams(ctx, client, gateway)
	synced, err := s.persistGateway(ctx, source, gateway, specs, false, actorID, name, profile)
	if err != nil {
		return LoRaWANV2CreateGatewayResult{}, err
	}
	result.Sync = &synced
	needsConfig := created
	if !created {
		history, historyErr := client.Request(ctx, http.MethodGet, "/device/"+url.PathEscape(sn)+"/configs", url.Values{}, nil)
		if historyErr != nil {
			result.ConfigError = apperr.MessageOf(historyErr)
		} else if count, valid := loRaWANV2ConfigurationCount(history); !valid {
			result.ConfigError = "unable to read gateway configuration history"
		} else {
			needsConfig = count == 0
		}
	}
	if needsConfig {
		config, configErr := NormalizeLoRaWANV2GatewayConfig(DefaultLoRaWANV2GatewayConfig(sn), sn)
		if configErr == nil {
			_, configErr = client.Request(ctx, http.MethodPost, "/device/"+url.PathEscape(sn)+"/config", url.Values{}, config)
		}
		if configErr != nil {
			result.ConfigError = apperr.MessageOf(configErr)
		}
	}
	if catalogErr != nil {
		result.CatalogWarning = apperr.MessageOf(catalogErr)
	}
	_, err = s.syncPhysicalNodes(ctx, result.Sync.Device.ID, source.ID, gateway.SN, client)
	return result, err
}
func (s *Service) SyncLoRaWANV2Gateway(ctx context.Context, input SyncLoRaWANV2GatewayInput) (LoRaWANV2GatewaySyncResult, error) {
	if input.DataSourceID == uuid.Nil || input.ActorUserID == uuid.Nil || strings.TrimSpace(input.GatewaySN) == "" {
		return LoRaWANV2GatewaySyncResult{}, apperr.New(apperr.KindInvalidArgument, "data source, gateway sn and actor are required")
	}
	source, err := s.loadLoRaWANV2DataSource(ctx, input.DataSourceID)
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	gateway, err := client.getGateway(ctx, strings.TrimSpace(input.GatewaySN))
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	return s.syncLoRaWANV2Gateway(ctx, source, client, gateway, input.ActorUserID)
}

// Sensor edits only reconcile their node. A full gateway scan per edit makes
// batch updates quadratic and lets an unrelated node failure block this node.
func (s *Service) syncLoRaWANV2Node(ctx context.Context, input SyncLoRaWANV2GatewayInput, node int) error {
	source, err := s.loadLoRaWANV2DataSource(ctx, input.DataSourceID)
	if err != nil {
		return err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return err
	}
	unlock, err := s.waitForNodeSyncLock(ctx, source.ID.String()+"/lorawan_v2/"+input.GatewaySN)
	if err != nil {
		return err
	}
	defer unlock()
	gateway, err := client.getGateway(ctx, input.GatewaySN)
	if err != nil {
		return err
	}
	specs, err := loraWANV2DiscoverStreams(ctx, client, gateway, node)
	if err != nil {
		return err
	}
	_, err = s.persistLoRaWANV2Gateway(ctx, source, gateway, specs, false, input.ActorUserID, node)
	return err
}
func (s *Service) SyncAllLoRaWANV2Gateways(ctx context.Context, input SyncAllLoRaWANV2GatewaysInput) (LoRaWANV2AllGatewaysSyncResult, error) {
	result := LoRaWANV2AllGatewaysSyncResult{DataSourceID: input.DataSourceID, Failures: []LoRaWANV2SyncFailure{}}
	if input.DataSourceID == uuid.Nil || input.ActorUserID == uuid.Nil {
		return result, apperr.New(apperr.KindInvalidArgument, "data source and actor are required")
	}
	source, err := s.loadLoRaWANV2DataSource(ctx, input.DataSourceID)
	if err != nil {
		return result, err
	}
	client, err := newLoRaWANV2Client(ctx, s.Runtime.Resolver, platform.DataSourceFromSQL(source))
	if err != nil {
		return result, err
	}
	for page := 1; ; page++ {
		gateways, pagination, err := client.listGateways(ctx, page, loraWANV2MaxPageSize)
		if err != nil {
			return result, err
		}
		result.Total += len(gateways)
		for _, gateway := range gateways {
			platform.ReportSyncProgress(ctx, result)
			var existing uuid.UUID
			lookupErr := s.DB.QueryRow(ctx, `SELECT device_id FROM device_source_refs WHERE data_source_id=$1 AND external_key=$2 AND adapter_code='lorawan_v2'`, source.ID, gateway.SN).Scan(&existing)
			_, syncErr := s.syncLoRaWANV2Gateway(ctx, source, client, gateway, input.ActorUserID)
			if syncErr != nil {
				result.Failed++
				result.Failures = append(result.Failures, LoRaWANV2SyncFailure{GatewaySN: gateway.SN, Error: apperr.MessageOf(syncErr)})
				continue
			}
			result.Synced++
			if lookupErr == nil {
				result.Updated++
			} else if errors.Is(lookupErr, pgx.ErrNoRows) {
				result.Created++
			} else {
				result.Failed++
				result.Failures = append(result.Failures, LoRaWANV2SyncFailure{GatewaySN: gateway.SN, Error: apperr.MessageOf(lookupErr)})
			}
		}
		if len(gateways) < loraWANV2MaxPageSize || (pagination.TotalPage > 0 && page >= pagination.TotalPage) {
			break
		}
	}
	return result, nil
}
func (s *Service) syncLoRaWANV2Gateway(ctx context.Context, source sqlc.DataSource, client *LoraWANV2Client, gateway LoRaWANV2Gateway, actorID uuid.UUID) (LoRaWANV2GatewaySyncResult, error) {
	unlock, err := s.LockSourceSync(ctx, source.ID.String()+"/lorawan_v2/"+gateway.SN)
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	defer unlock()
	gateway, err = client.getGateway(ctx, gateway.SN)
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	// Recover platform semantics for configurations that predate snapshots. The
	// exact source-native content must match; unmatched configurations remain
	// unmanaged and therefore keep their raw metric keys.
	var existingDeviceID uuid.UUID
	if lookupErr := s.DB.QueryRow(ctx, `SELECT device_id FROM device_source_refs WHERE data_source_id=$1 AND external_key=$2 AND adapter_code='lorawan_v2'`, source.ID, gateway.SN).Scan(&existingDeviceID); lookupErr == nil {
		registry, registryErr := readPhysicalNodes(ctx, client, gateway.SN)
		if registryErr != nil {
			return LoRaWANV2GatewaySyncResult{}, registryErr
		}
		for _, physical := range registry.Data {
			index := *physical.NodeIndex
			payload, readErr := client.Request(ctx, http.MethodGet, "/device/"+url.PathEscape(gateway.SN)+"/node/"+strconv.Itoa(index)+"/sensor_config/latest", url.Values{}, nil)
			if readErr == nil {
				_, _ = s.describeLoRaWANV2NodeConfig(ctx, existingDeviceID, index, payload)
			}
		}
	}
	specs, err := loraWANV2DiscoverStreams(ctx, client, gateway)
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}

	result, err := s.persistLoRaWANV2Gateway(ctx, source, gateway, specs, false, actorID)
	if err == nil {
		_, err = s.syncPhysicalNodes(ctx, result.Device.ID, source.ID, gateway.SN, client)
	}
	return result, err
}
func (s *Service) persistLoRaWANV2Gateway(ctx context.Context, source sqlc.DataSource, gateway LoRaWANV2Gateway, specs []loraWANV2StreamSpec, catalogComplete bool, actorID uuid.UUID, nodeScope ...int) (LoRaWANV2GatewaySyncResult, error) {
	return s.persistGateway(ctx, source, gateway, specs, catalogComplete, actorID, "", platform.Registration{}, nodeScope...)
}
func (s *Service) persistGateway(ctx context.Context, source sqlc.DataSource, gateway LoRaWANV2Gateway, specs []loraWANV2StreamSpec, catalogComplete bool, actorID uuid.UUID, name string, profile platform.Registration, nodeScope ...int) (LoRaWANV2GatewaySyncResult, error) {
	tx, err := s.DB.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, apperr.Wrap(apperr.KindInternal, "begin lorawan_v2 gateway sync", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()
	q := s.Queries.WithTx(tx)
	var ref LoRaWANV2GatewayRef
	lookupErr := tx.QueryRow(ctx, `SELECT device_id, data_source_id, external_key, status, synced_at FROM device_source_refs WHERE data_source_id=$1 AND external_key=$2 AND adapter_code='lorawan_v2'`, source.ID, gateway.SN).Scan(&ref.DeviceID, &ref.DataSourceID, &ref.GatewaySN, &ref.Status, &ref.SyncedAt)
	if name == "" {
		name = "LoRa 网关 " + gateway.SN
	}
	var device sqlc.Device
	if lookupErr == nil {
		device, err = q.GetDevice(ctx, ref.DeviceID)
		if err == nil {
			// The display name is owned by the platform. Discovery supplies the
			// default only on creation; synchronization must preserve user edits.
			_, err = tx.Exec(ctx, `UPDATE devices SET serial_no=$2,updated_at=now() WHERE id=$1`, device.ID, gateway.SN)
			if err == nil {
				device, err = q.GetDevice(ctx, device.ID)
			}
		}
		if err != nil {
			return LoRaWANV2GatewaySyncResult{}, platform.MapWriteError(err, "update lorawan_v2 gateway")
		}
	} else if errors.Is(lookupErr, pgx.ErrNoRows) {
		device, err = q.CreateDevice(ctx, sqlc.CreateDeviceParams{ProductID: nil, Name: name})
		if err == nil {
			err = profile.Initialize(ctx, tx, device.ID, "lorawan_v2")
		}
		if err == nil {
			_, err = tx.Exec(ctx, `UPDATE devices SET serial_no=$2,updated_at=now() WHERE id=$1`, device.ID, gateway.SN)
		}
		if err == nil {
			device, err = q.GetDevice(ctx, device.ID)
		}
		if err != nil {
			return LoRaWANV2GatewaySyncResult{}, platform.MapWriteError(err, "create lorawan_v2 gateway")
		}
	} else {
		return LoRaWANV2GatewaySyncResult{}, apperr.Wrap(apperr.KindInternal, "lookup lorawan_v2 gateway reference", lookupErr)
	}
	device, err = q.UpdateDeviceType(ctx, sqlc.UpdateDeviceTypeParams{ID: device.ID, DeviceType: "gateway"})
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, platform.MapWriteError(err, "set lorawan_v2 gateway type")
	}
	if _, err := tx.Exec(ctx, `INSERT INTO device_capabilities(device_id,capability_code) VALUES($1,'firmware_update') ON CONFLICT (device_id,capability_code) DO NOTHING`, device.ID); err != nil {
		return LoRaWANV2GatewaySyncResult{}, platform.MapWriteError(err, "enable lorawan_v2 firmware updates")
	}
	var boundCount int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM lorawan_physical_nodes WHERE gateway_device_id=$1`, device.ID).Scan(&boundCount); err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	if err := q.UpsertLoRaWANV2Metadata(ctx, sqlc.UpsertLoRaWANV2MetadataParams{DeviceID: device.ID, Key: "lorawan_v2_nodes_count", Name: "已绑定节点数", ValueType: "number", Column5: []byte(strconv.Itoa(boundCount)), CreatedBy: actorID}); err != nil {
		return LoRaWANV2GatewaySyncResult{}, platform.MapWriteError(err, "upsert lorawan_v2 node count")
	}
	if _, err := tx.Exec(ctx, `INSERT INTO device_source_refs (device_id, data_source_id, adapter_code, external_key, status, synced_at) VALUES ($1,$2,'lorawan_v2',$3,'active',now()) ON CONFLICT (data_source_id, adapter_code, external_key) DO UPDATE SET device_id=EXCLUDED.device_id,status='active',synced_at=now(),updated_at=now()`, device.ID, source.ID, gateway.SN); err != nil {
		return LoRaWANV2GatewaySyncResult{}, apperr.Wrap(apperr.KindInternal, "upsert lorawan_v2 gateway reference", err)
	}
	if err := tx.QueryRow(ctx, `SELECT device_id, data_source_id, external_key, status, synced_at FROM device_source_refs WHERE data_source_id=$1 AND external_key=$2 AND adapter_code='lorawan_v2'`, source.ID, gateway.SN).Scan(&ref.DeviceID, &ref.DataSourceID, &ref.GatewaySN, &ref.Status, &ref.SyncedAt); err != nil {
		return LoRaWANV2GatewaySyncResult{}, apperr.Wrap(apperr.KindInternal, "read lorawan_v2 gateway reference", err)
	}
	streams, bindings, err := s.projectLoRaWANV2Streams(ctx, tx, source.ID, device.ID, specs, catalogComplete, actorID, nodeScope...)
	if err != nil {
		return LoRaWANV2GatewaySyncResult{}, err
	}
	if len(nodeScope) == 0 {
		missing, err := missingGatewayStatusSpecs(ctx, q, ref)
		if err != nil {
			return LoRaWANV2GatewaySyncResult{}, err
		}
		if len(missing) > 0 {
			statusStreams, statusBindings, err := s.projectLoRaWANV2Streams(ctx, tx, source.ID, device.ID, missing, false, actorID)
			if err != nil {
				return LoRaWANV2GatewaySyncResult{}, err
			}
			streams = append(streams, statusStreams...)
			bindings = append(bindings, statusBindings...)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return LoRaWANV2GatewaySyncResult{}, apperr.Wrap(apperr.KindInternal, "commit lorawan_v2 gateway sync", err)
	}
	committed = true
	return LoRaWANV2GatewaySyncResult{Device: platform.SyncedDeviceFromSQL(device, nil), SourceRef: ref, Gateway: gateway, DataStreams: streams, Bindings: bindings}, nil
}

// projectLoRaWANV2Streams updates the existing position's catalogue without
// changing its gateway mapping, metadata or business attributes.
func (s *Service) projectLoRaWANV2Streams(ctx context.Context, tx pgx.Tx, sourceID, deviceID uuid.UUID, specs []loraWANV2StreamSpec, catalogComplete bool, actorID uuid.UUID, nodeScope ...int) ([]platform.SyncedDataStream, []platform.DataStreamBinding, error) {
	q := s.Queries.WithTx(tx)
	specs = s.enrichLoRaWANV2StreamSpecs(ctx, deviceID, specs)
	streams := make([]platform.SyncedDataStream, 0, len(specs))
	bindings := make([]platform.DataStreamBinding, 0, len(specs))
	for _, spec := range specs {
		stream, err := q.UpsertDataStreamFromSync(ctx, sqlc.UpsertDataStreamFromSyncParams{DeviceID: deviceID, Code: spec.Code, Name: spec.Name, Type: "telemetry", Unit: platform.OptionalString(spec.Unit), CreatedBy: actorID})
		if err != nil {
			return nil, nil, platform.MapWriteError(err, "upsert lorawan_v2 stream")
		}
		var classification loraWANV2TelemetryConfig
		if err := json.Unmarshal(spec.AdapterConfig, &classification); err != nil {
			return nil, nil, err
		}
		stream, err = q.SetDataStreamPurpose(ctx, sqlc.SetDataStreamPurposeParams{ID: stream.ID, Purpose: loRaWANV2StreamPurpose(classification.NodeIndex, classification.Metric)})
		if err != nil {
			return nil, nil, err
		}
		if stream.Purpose == "measurement" && spec.StandardCode != "" {
			if err := standardmetric.Inherit(ctx, tx, stream.ID, standardmetric.Details{Code: spec.StandardCode}); err != nil {
				return nil, nil, err
			}
		}
		binding, err := upsertLoRaWANV2DataStreamBinding(ctx, q, sourceID, stream.ID, spec.AdapterConfig, actorID)
		if err != nil {
			return nil, nil, err
		}
		streams = append(streams, platform.SyncedDataStreamFromSQL(stream))
		bindings = append(bindings, binding)
	}
	activeCodes := make([]string, 0, len(specs))
	for _, spec := range specs {
		activeCodes = append(activeCodes, spec.Code)
	}
	if catalogComplete || len(nodeScope) > 0 {
		scope := 0
		if len(nodeScope) > 0 {
			scope = nodeScope[0]
		}
		if _, err := tx.Exec(ctx, `WITH stale AS (
  SELECT ds.id FROM data_streams ds JOIN data_stream_bindings b ON b.data_stream_id=ds.id
  WHERE ds.device_id=$1 AND b.data_source_id=$2 AND b.adapter_code='lorawan_v2' AND b.status='active'
   AND b.adapter_config_json ? 'node_index' AND NOT (ds.code=ANY($3::text[]))
   AND ($4::int=0 OR b.adapter_config_json->>'node_index'=$4::text)
 ), disabled AS (UPDATE data_stream_bindings SET status='disabled',updated_at=now() WHERE data_stream_id IN (SELECT id FROM stale) AND status='active' RETURNING data_stream_id)
	 UPDATE data_streams SET status='disabled',updated_at=now() WHERE id IN (SELECT data_stream_id FROM disabled)`, deviceID, sourceID, activeCodes, scope); err != nil {
			return nil, nil, apperr.Wrap(apperr.KindInternal, "disable removed node metrics", err)
		}
	}
	return streams, bindings, nil
}

func loraWANV2MetricSpec(gatewaySN string, node *int, metric, unit, configHash string) loraWANV2StreamSpec {
	prefix, name := "gateway", "网关"
	if node != nil {
		prefix, name = "node_"+strconv.Itoa(*node), "节点 "+strconv.Itoa(*node)
	}
	metricName := loraWANV2MetricNames[metric]
	if metricName == "" {
		metricName = metric
	}
	config, _ := json.Marshal(loraWANV2TelemetryConfig{GatewaySN: gatewaySN, NodeIndex: node, Metric: metric})
	return loraWANV2StreamSpec{
		Code: loraWANV2StreamCode(prefix, metric), Name: name + " · " + metricName,
		Unit: unit, AdapterConfig: config, ConfigHash: configHash,
	}
}

func loraWANV2DiscoverStreams(ctx context.Context, client *LoraWANV2Client, gateway LoRaWANV2Gateway, nodeScope ...int) ([]loraWANV2StreamSpec, error) {
	if gateway.NodeCount < 0 || gateway.NodeCount > 254 {
		return nil, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 node count")
	}
	specs := []loraWANV2StreamSpec{}
	seen := map[string]string{}
	appendMetrics := func(node *int, units map[string]string, configHash string) error {
		keys := make([]string, 0, len(units))
		for key := range units {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			spec := loraWANV2MetricSpec(gateway.SN, node, key, units[key], configHash)
			if previous, ok := seen[spec.Code]; ok && previous != key {
				return apperr.New(apperr.KindDataSource, "lorawan_v2 metric codes collide: "+previous+" / "+key)
			}
			seen[spec.Code] = key
			specs = append(specs, spec)
		}
		return nil
	}
	if len(nodeScope) > 0 && (nodeScope[0] < 1 || nodeScope[0] > 254) {
		return nil, apperr.New(apperr.KindInvalidArgument, "node_index is outside gateway node range")
	}
	if len(nodeScope) == 0 {
		end := time.Now().UTC()
		records, _, err := client.listRecords(ctx, loraWANV2TelemetryConfig{GatewaySN: gateway.SN}, end.AddDate(0, 0, -3), end, 1)
		if err != nil {
			return nil, err
		}
		gatewayMetrics := map[string]string{}
		for _, record := range records {
			for key, raw := range record.Values {
				if key != "ts" && key != "meta" {
					if _, ok := loraWANV2Number(raw); ok {
						gatewayMetrics[key] = loraWANV2GatewayMetricUnits[key]
					}
				}
			}
		}
		if err := appendMetrics(nil, gatewayMetrics, ""); err != nil {
			return nil, err
		}
	}
	indices := []int{}
	if len(nodeScope) > 0 {
		indices = append(indices, nodeScope[0])
	} else {
		nodes, err := readPhysicalNodes(ctx, client, gateway.SN)
		if err != nil {
			return nil, err
		}
		for _, node := range nodes.Data {
			indices = append(indices, *node.NodeIndex)
		}
	}
	for _, index := range indices {
		units, configHash, err := loraWANV2NodeMetricCatalog(ctx, client, gateway.SN, index)
		if err != nil {
			return nil, apperr.Wrap(apperr.KindDataSource, "read node "+strconv.Itoa(index)+" sensor configuration", err)
		}
		for key, unit := range loraWANV2NodeDiagnosticMetrics {
			if _, configured := units[key]; !configured {
				units[key] = unit
			}
		}
		if err := appendMetrics(&index, units, configHash); err != nil {
			return nil, err
		}
	}
	return specs, nil
}
func loraWANV2NodeMetricUnits(ctx context.Context, client *LoraWANV2Client, gatewaySN string, nodeIndex int) (map[string]string, error) {
	units, _, err := loraWANV2NodeMetricCatalog(ctx, client, gatewaySN, nodeIndex)
	return units, err
}
func loraWANV2NodeMetricCatalog(ctx context.Context, client *LoraWANV2Client, gatewaySN string, nodeIndex int) (map[string]string, string, error) {
	payload, err := client.Request(ctx, http.MethodGet, "/device/"+url.PathEscape(gatewaySN)+"/node/"+strconv.Itoa(nodeIndex)+"/sensor_config/latest", url.Values{}, nil)
	if errors.Is(err, ErrLoRaWANV2SensorConfigNotFound) {
		return map[string]string{}, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	units, err := parseLoRaWANV2MetricUnits(payload)
	if err != nil {
		return nil, "", err
	}
	var config struct {
		Content json.RawMessage `json:"content"`
	}
	if json.Unmarshal(payload, &config) != nil {
		return units, "", nil
	}
	var normalized any
	if json.Unmarshal(config.Content, &normalized) != nil {
		return units, "", nil
	}
	raw, _ := json.Marshal(normalized)
	sum := sha256.Sum256(raw)
	return units, hex.EncodeToString(sum[:]), nil
}
func parseLoRaWANV2MetricUnits(payload json.RawMessage) (map[string]string, error) {
	var config struct {
		Content json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(payload, &config); err != nil {
		return nil, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 sensor configuration")
	}
	if len(config.Content) == 0 || string(config.Content) == "null" {
		return nil, apperr.New(apperr.KindDataSource, "lorawan_v2 sensor configuration has no content")
	}
	var content []any
	if err := json.Unmarshal(config.Content, &content); err != nil {
		return nil, apperr.New(apperr.KindDataSource, "lorawan_v2 sensor configuration must be an array")
	}
	result := map[string]string{}
	var scan func([]any, bool) error
	scan = func(items []any, sdi bool) error {
		if len(items) == 2 && items[0] == "iic" {
			inner, ok := items[1].([]any)
			if !ok || len(inner) != 3 {
				return apperr.New(apperr.KindDataSource, "invalid lorawan_v2 IIC configuration")
			}
			keys, ok := inner[2].([]any)
			if !ok {
				return apperr.New(apperr.KindDataSource, "invalid lorawan_v2 IIC metric keys")
			}
			for _, raw := range keys {
				key, ok := raw.(string)
				if !ok || strings.TrimSpace(key) == "" {
					return apperr.New(apperr.KindDataSource, "invalid lorawan_v2 IIC metric key")
				}
				if _, exists := result[key]; exists {
					return apperr.New(apperr.KindDataSource, "duplicate lorawan_v2 metric: "+key)
				}
				result[key] = ""
			}
			return nil
		}
		if len(items) >= 3 || (sdi && len(items) == 2) {
			key, keyOK := items[0].(string)
			_, ruleOK := items[1].(string)
			unit, unitOK := "", sdi
			if len(items) >= 3 {
				unit, unitOK = items[2].(string)
			}
			if keyOK && ruleOK && unitOK && strings.TrimSpace(key) != "" {
				if _, exists := result[key]; exists {
					return apperr.New(apperr.KindDataSource, "duplicate lorawan_v2 metric: "+key)
				}
				result[key] = strings.TrimSpace(unit)
				return nil
			}
		}
		if len(items) == 2 && items[0] == "sdi" {
			sdi = true
		}
		for _, item := range items {
			if nested, ok := item.([]any); ok {
				if err := scan(nested, sdi); err != nil {
					return err
				}
			}
		}
		return nil
	}
	if err := scan(content, false); err != nil {
		return nil, err
	}
	if len(content) > 0 && len(result) == 0 {
		return nil, apperr.New(apperr.KindDataSource, "unrecognized lorawan_v2 sensor configuration")
	}
	return result, nil
}
func loraWANV2StreamCode(prefix, metric string) string {
	metric = strings.ToLower(strings.TrimSpace(metric))
	var builder strings.Builder
	for _, char := range metric {
		if (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') {
			builder.WriteRune(char)
		} else {
			builder.WriteByte('_')
		}
	}
	value := strings.Trim(builder.String(), "_")
	if value == "" {
		value = "metric"
	}
	return "lora_" + prefix + "_" + value
}
func upsertLoRaWANV2DataStreamBinding(ctx context.Context, q *sqlc.Queries, sourceID, streamID uuid.UUID, cfg json.RawMessage, actorID uuid.UUID) (platform.DataStreamBinding, error) {
	input := platform.CreateDataStreamBindingInput{DataStreamID: streamID, DataSourceID: sourceID, AdapterCode: platform.AdapterLoRaWANV2, PayloadType: "json", AdapterConfigJSON: cfg, ActorUserID: actorID}
	normalized, err := platform.NormalizeBinding(input, "active", BindingDefinition())
	if err != nil {
		return platform.DataStreamBinding{}, err
	}
	current, err := q.GetActiveDataStreamBinding(ctx, streamID)
	if errors.Is(err, pgx.ErrNoRows) {
		// Disabled mappings still participate in the unique index. Reactivate the
		// existing native mapping instead of inserting it again during discovery.
		bindings, listErr := q.ListDataStreamBindingsByDataStream(ctx, streamID)
		if listErr != nil {
			return platform.DataStreamBinding{}, apperr.Wrap(apperr.KindInternal, "lookup disabled lorawan_v2 binding", listErr)
		}
		for _, binding := range bindings {
			if binding.DataSourceID == sourceID && binding.AdapterCode == platform.AdapterLoRaWANV2 && binding.PayloadType == "json" && platform.DerefString(binding.TableName) == "" && platform.DerefString(binding.DeviceKeyField) == "" && platform.DerefString(binding.DeviceKeyValue) == "" && platform.DerefString(binding.TimeField) == "" && platform.DerefString(binding.ValueField) == "" {
				current, err = binding, nil
				break
			}
		}
	}
	if err == nil {
		updated, err := q.UpdateDataStreamBinding(ctx, sqlc.UpdateDataStreamBindingParams{ID: current.ID, DataSourceID: sourceID, AdapterCode: normalized.AdapterCode, DatabaseName: normalized.DatabaseName, SchemaName: normalized.SchemaName, TableName: normalized.TableName, DeviceKeyField: normalized.DeviceKeyField, DeviceKeyValue: normalized.DeviceKeyValue, TimeField: normalized.TimeField, ValueField: normalized.ValueField, PayloadType: normalized.PayloadType, AdapterConfigJson: normalized.AdapterConfigJSON, Status: normalized.Status})
		if err != nil {
			return platform.DataStreamBinding{}, platform.MapWriteError(err, "update lorawan_v2 data stream binding")
		}
		return platform.BindingFromSQL(updated), nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return platform.DataStreamBinding{}, apperr.Wrap(apperr.KindInternal, "lookup lorawan_v2 data stream binding", err)
	}
	created, err := q.CreateDataStreamBinding(ctx, sqlc.CreateDataStreamBindingParams{DataStreamID: streamID, DataSourceID: sourceID, AdapterCode: normalized.AdapterCode, DatabaseName: normalized.DatabaseName, SchemaName: normalized.SchemaName, TableName: normalized.TableName, DeviceKeyField: normalized.DeviceKeyField, DeviceKeyValue: normalized.DeviceKeyValue, TimeField: normalized.TimeField, ValueField: normalized.ValueField, PayloadType: normalized.PayloadType, AdapterConfigJson: normalized.AdapterConfigJSON, CreatedBy: actorID, CreatedByType: "system_admin"})
	if err != nil {
		return platform.DataStreamBinding{}, platform.MapWriteError(err, "create lorawan_v2 data stream binding")
	}
	return platform.BindingFromSQL(created), nil
}
func parseLoRaWANV2TelemetryConfig(raw json.RawMessage) (loraWANV2TelemetryConfig, error) {
	var cfg loraWANV2TelemetryConfig
	if err := json.Unmarshal(raw, &cfg); err != nil || strings.TrimSpace(cfg.GatewaySN) == "" || strings.TrimSpace(cfg.Metric) == "" {
		return cfg, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 adapter_config")
	}
	if cfg.NodeIndex != nil && *cfg.NodeIndex < 1 {
		return cfg, apperr.New(apperr.KindDataSource, "invalid lorawan_v2 node_index")
	}
	return cfg, nil
}
func (r *Runtime) QueryLoRaWANV2Telemetry(ctx context.Context, source platform.DataSource, req platform.TelemetryQuery) (platform.TelemetryResult, error) {
	if req.Limit <= 0 {
		return platform.TelemetryResult{}, apperr.New(apperr.KindInvalidArgument, "limit must be greater than 0")
	}
	if req.Binding.PayloadType != "json" {
		return platform.TelemetryResult{}, apperr.New(apperr.KindDataSource, "lorawan_v2 requires json telemetry payload")
	}
	cfg, err := parseLoRaWANV2TelemetryConfig(req.Binding.AdapterConfigJSON)
	if err != nil {
		return platform.TelemetryResult{}, err
	}
	client, err := newLoRaWANV2Client(ctx, r.Resolver, source)
	if err != nil {
		return platform.TelemetryResult{}, err
	}
	results, _, err := queryLoRaWANV2Metrics(ctx, client, cfg, []string{cfg.Metric}, req.Start, req.End, req.Limit, req.Adaptive, req.TargetPoints)
	if err != nil {
		return platform.TelemetryResult{}, err
	}
	return results[cfg.Metric], nil
}
func (r *Runtime) queryLoRaWANV2TelemetryBatch(ctx context.Context, source platform.DataSource, req platform.TelemetryBatchQuery, bindings []platform.DataStreamBinding, result *platform.TelemetryBatchResult) error {
	if len(bindings) == 0 {
		return nil
	}
	client, err := newLoRaWANV2Client(ctx, r.Resolver, source)
	if err != nil {
		return err
	}
	groups := map[string][]struct {
		binding platform.DataStreamBinding
		config  loraWANV2TelemetryConfig
	}{}
	for _, binding := range bindings {
		cfg, err := parseLoRaWANV2TelemetryConfig(binding.AdapterConfigJSON)
		if err != nil {
			if result.Errors == nil {
				result.Errors = map[uuid.UUID]string{}
			}
			result.Errors[binding.DataStreamID] = apperr.MessageOf(err)
			continue
		}
		key := cfg.GatewaySN + "/gateway"
		if cfg.NodeIndex != nil {
			key = cfg.GatewaySN + "/node/" + strconv.Itoa(*cfg.NodeIndex)
		}
		groups[key] = append(groups[key], struct {
			binding platform.DataStreamBinding
			config  loraWANV2TelemetryConfig
		}{binding, cfg})
	}
	for _, group := range groups {
		metrics := make([]string, 0, len(group))
		for _, item := range group {
			metrics = append(metrics, item.config.Metric)
		}
		series, rows, err := queryLoRaWANV2Metrics(ctx, client, group[0].config, metrics, req.Start, req.End, req.Limit, req.Adaptive, req.TargetPoints)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if result.Errors == nil {
				result.Errors = map[uuid.UUID]string{}
			}
			for _, item := range group {
				result.Errors[item.binding.DataStreamID] = apperr.MessageOf(err)
			}
			continue
		}
		result.SourceScans++
		result.RowsRead += rows
		for _, item := range group {
			result.Series[item.binding.DataStreamID] = series[item.config.Metric]
		}
	}
	return nil
}
func loraWANV2Points(records []loraWANV2Record, metric string) []platform.TelemetryPoint {
	points := make([]platform.TelemetryPoint, 0, len(records))
	for _, record := range records {
		if value, ok := loraWANV2Number(record.Values[metric]); ok {
			points = append(points, platform.TelemetryPoint{Timestamp: record.Timestamp, Value: value, Quality: "valid"})
		}
	}
	return points
}
func (s *Service) LoRaWANV2GatewayForDevice(ctx context.Context, deviceID uuid.UUID) (LoRaWANV2GatewayRef, error) {
	var ref LoRaWANV2GatewayRef
	err := s.DB.QueryRow(ctx, `SELECT device_id, data_source_id, external_key, status, synced_at FROM device_source_refs WHERE device_id=$1 AND adapter_code='lorawan_v2' AND status='active'`, deviceID).Scan(&ref.DeviceID, &ref.DataSourceID, &ref.GatewaySN, &ref.Status, &ref.SyncedAt)
	if err != nil {
		return ref, platform.MapNotFoundOrInternal(err, "lorawan_v2 device reference not found")
	}
	return ref, nil
}
func LoraWANV2PathSN(sn string) (string, error) {
	sn = strings.TrimSpace(sn)
	if sn == "" || strings.ContainsAny(sn, "/\\") {
		return "", apperr.New(apperr.KindInvalidArgument, "gateway sn is required")
	}
	return sn, nil
}

func loRaWANV2StreamPurpose(node *int, metric string) string {
	switch metric {
	case "longitude", "latitude", "altitude":
		return "location"
	}
	if node == nil {
		return "status"
	}
	if _, ok := loraWANV2NodeDiagnosticMetrics[metric]; ok {
		return "status"
	}
	return "measurement"
}

// Configuration writes have already reached the source. A busy gateway must not
// discard their platform projection. Retry only lock acquisition, never the write.
func (s *Service) waitForNodeSyncLock(ctx context.Context, key string) (func(), error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		unlock, err := s.LockSourceSync(ctx, key)
		if err == nil || apperr.KindOf(err) != apperr.KindConflict {
			return unlock, err
		}
		// LockSourceSync releases its pooled connection on conflict, leaving database
		// connections available to the sync that currently owns the gateway lock.
		timer := time.NewTimer(100 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
}
