package thcpn

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"thcpn-gin/internal/apperr"
	platform "thcpn-gin/internal/datasource/platform"
	"time"

	"github.com/google/uuid"
)

const (
	defaultTHCPNTableIndexField = "device_data_index"
	defaultTHCPNTableNameField  = "tb_name"
	defaultTHCPNIndexStartField = "start_at"
	defaultTHCPNIndexEndField   = "end_at"
	defaultTHCPNDeviceIDField   = "device_id"
	defaultTHCPNDataField       = "data"
	defaultTHCPNTimeField       = "ts"
	defaultTHCPNTypeField       = "type"
	defaultTHCPNDeletedAtField  = "deleted_at"
	defaultTHCPNIDField         = "id"
	defaultTHCPNMaxShardTables  = 8
)
const thcpnMonthlyShardTablePrefix = "device_data_"
const (
	thcpnShardStrategyCutover = "cutover"
	thcpnShardStrategyIndex   = "index"
)

var (
	thcpnShardTablePattern       = regexp.MustCompile(`^device_data_[0-9]+$`)
	thcpnMonthlyShardCutoverDate = time.Date(2026, time.July, 1, 0, 0, 0, 0, time.UTC)
)

type thcpnLegacyBindingConfig struct {
	ExternalDeviceID int64  `json:"external_device_id"`
	LegacyDeviceID   int64  `json:"legacy_device_id"`
	RowType          string `json:"row_type"`
	JSONKey          string `json:"json_key"`
	ImageKey         string `json:"image_key"`
	ValuePath        string `json:"value_path"`
	ObjectKeyPath    string `json:"object_key_path"`
	MediaType        string `json:"media_type"`
	PublicURLPrefix  string `json:"public_url_prefix"`
	ShardStrategy    string `json:"shard_strategy"`

	TableIndex      string `json:"table_index"`
	TableNameField  string `json:"table_name_field"`
	IndexStartField string `json:"index_start_field"`
	IndexEndField   string `json:"index_end_field"`
	DeviceIDField   string `json:"device_id_field"`
	DataField       string `json:"data_field"`
	TimeField       string `json:"time_field"`
	TypeField       string `json:"type_field"`
	DeletedAtField  string `json:"deleted_at_field"`
	IDField         string `json:"id_field"`
	MaxShardTables  int    `json:"max_shard_tables"`
}
type thcpnShardTable struct {
	Name string
}
type thcpnTelemetryShardResult struct {
	Points      []platform.TelemetryPoint
	SkippedRows int
}
type thcpnBatchMetric struct {
	Binding platform.DataStreamBinding
	Config  thcpnLegacyBindingConfig
}
type thcpnBatchAccumulator struct {
	metric    thcpnBatchMetric
	collector *platform.AdaptiveTelemetryCollector
	points    []platform.TelemetryPoint
	skipped   int
}

type observationShardRange struct {
	thcpnShardTable
	start, end time.Time
}

// Route each Beijing calendar month independently: a single query may span
// both the legacy index and monthly storage. MySQL timestamps have at most
// microsecond precision and both bounds in the measurement queries are inclusive.
func observationShardRanges(ctx context.Context, db *sql.DB, cfg thcpnLegacyBindingConfig, start, end time.Time) ([]observationShardRange, error) {
	var ranges []observationShardRange
	for from := start; !from.After(end); {
		next := sourceMonthStart(from).AddDate(0, 1, 0)
		to := end
		if !next.After(end) {
			to = next.Add(-time.Microsecond)
		}
		shards, err := queryTHCPNShardTables(ctx, db, cfg, from, to)
		if err != nil {
			return nil, err
		}
		for _, shard := range shards {
			ranges = append(ranges, observationShardRange{shard, from, to})
		}
		from = next
	}
	return ranges, nil
}

func (r *Runtime) QueryThcpnLegacyMySQLTelemetry(ctx context.Context, source platform.DataSource, req platform.TelemetryQuery) (platform.TelemetryResult, error) {
	if source.Type != "mysql" {
		return platform.TelemetryResult{}, apperr.New(apperr.KindDataSource, "thcpn_legacy_mysql adapter requires mysql data source type")
	}
	if err := platform.ValidateTelemetryQuery(req); err != nil {
		return platform.TelemetryResult{}, err
	}
	cfg, err := telemetryReadConfig(req.Binding)
	if err != nil {
		return platform.TelemetryResult{}, err
	}
	db, err := r.OpenMySQL(ctx, source)
	if err != nil {
		return platform.TelemetryResult{}, err
	}

	shards, err := observationShardRanges(ctx, db, cfg, req.Start, req.End)
	if err != nil {
		return platform.TelemetryResult{}, err
	}
	if req.Adaptive {
		return queryTHCPNAdaptiveTelemetry(ctx, db, shards, cfg, req)
	}
	points := make([]platform.TelemetryPoint, 0, req.Limit)
	skippedRows := 0
	for _, shard := range shards {
		shardResult, err := queryTHCPNShardTelemetry(ctx, db, shard.Name, cfg, shard.start, shard.end, req.Limit)
		if err != nil {
			return platform.TelemetryResult{}, err
		}
		points = append(points, shardResult.Points...)
		skippedRows += shardResult.SkippedRows
	}
	sort.SliceStable(points, func(i, j int) bool {
		return points[i].Timestamp.Before(points[j].Timestamp)
	})
	if len(points) > req.Limit {
		points = points[:req.Limit]
	}
	result := platform.TelemetryResult{
		Points:      points,
		SourceCount: len(points),
		Complete:    len(points) < req.Limit,
	}
	if skippedRows > 0 {
		result.Warnings = append(result.Warnings, platform.QueryWarning{
			Code:    "thcpn_config_mismatch",
			Message: fmt.Sprintf("部分历史数据与当前设备配置不匹配，已跳过 %d 条记录", skippedRows),
			Count:   skippedRows,
		})
	}
	return result, nil
}
func queryTHCPNAdaptiveTelemetry(ctx context.Context, db *sql.DB, shards []observationShardRange, cfg thcpnLegacyBindingConfig, req platform.TelemetryQuery) (platform.TelemetryResult, error) {
	collector := platform.NewAdaptiveTelemetryCollector(req.Start, req.End, req.Limit, req.TargetPoints)
	skippedRows := 0
	for _, shard := range shards {
		skipped, err := scanTHCPNShardTelemetry(ctx, db, shard.Name, cfg, shard.start, shard.end, 0, collector.Add)
		if err != nil {
			return platform.TelemetryResult{}, err
		}
		skippedRows += skipped
	}
	points, sampled := collector.Result()
	result := platform.TelemetryResult{
		Points:      points,
		SourceCount: collector.SourceCount,
		Sampled:     sampled,
		Complete:    true,
	}
	if skippedRows > 0 {
		result.Warnings = append(result.Warnings, platform.QueryWarning{
			Code:    "thcpn_config_mismatch",
			Message: fmt.Sprintf("部分历史数据与当前设备配置不匹配，已跳过 %d 条记录", skippedRows),
			Count:   skippedRows,
		})
	}
	return result, nil
}
func (r *Runtime) queryThcpnLegacyMySQLTelemetryBatch(ctx context.Context, source platform.DataSource, req platform.TelemetryBatchQuery, metrics []thcpnBatchMetric) (platform.TelemetryBatchResult, error) {
	result := platform.TelemetryBatchResult{Series: make(map[uuid.UUID]platform.TelemetryResult, len(metrics))}
	if source.Type != "mysql" {
		return result, apperr.New(apperr.KindDataSource, "thcpn_legacy_mysql adapter requires mysql data source type")
	}
	if len(metrics) == 0 {
		return result, nil
	}
	base := metrics[0].Config
	db, err := r.OpenMySQL(ctx, source)
	if err != nil {
		return result, err
	}
	shards, err := observationShardRanges(ctx, db, base, req.Start, req.End)
	if err != nil {
		return result, err
	}

	accumulators := make([]*thcpnBatchAccumulator, 0, len(metrics))
	for _, metric := range metrics {
		item := &thcpnBatchAccumulator{metric: metric, points: make([]platform.TelemetryPoint, 0, req.Limit)}
		if req.Adaptive {
			item.collector = platform.NewAdaptiveTelemetryCollector(req.Start, req.End, req.Limit, req.TargetPoints)
		}
		accumulators = append(accumulators, item)
	}
	for _, shard := range shards {
		rowsRead, scanErr := scanTHCPNShardTelemetryBatch(ctx, db, shard.Name, base, shard.start, shard.end, accumulators)
		if scanErr != nil {
			return result, scanErr
		}
		result.SourceScans++
		result.RowsRead += rowsRead
	}
	for _, accumulator := range accumulators {
		var telemetryResult platform.TelemetryResult
		if req.Adaptive {
			points, sampled := accumulator.collector.Result()
			telemetryResult = platform.TelemetryResult{Points: points, SourceCount: accumulator.collector.SourceCount, Sampled: sampled, Complete: true}
		} else {
			sort.SliceStable(accumulator.points, func(i, j int) bool { return accumulator.points[i].Timestamp.Before(accumulator.points[j].Timestamp) })
			if len(accumulator.points) > req.Limit {
				accumulator.points = accumulator.points[:req.Limit]
			}
			telemetryResult = platform.TelemetryResult{Points: accumulator.points, SourceCount: len(accumulator.points), Complete: len(accumulator.points) < req.Limit}
		}
		if accumulator.skipped > 0 {
			telemetryResult.Warnings = append(telemetryResult.Warnings, platform.QueryWarning{Code: "thcpn_config_mismatch", Message: fmt.Sprintf("部分历史数据与当前设备配置不匹配，已跳过 %d 条记录", accumulator.skipped), Count: accumulator.skipped})
		}
		result.Series[accumulator.metric.Binding.DataStreamID] = telemetryResult
	}
	return result, nil
}
func scanTHCPNShardTelemetryBatch(ctx context.Context, db *sql.DB, tableName string, cfg thcpnLegacyBindingConfig, start time.Time, end time.Time, accumulators []*thcpnBatchAccumulator) (int, error) {
	query := fmt.Sprintf(
		"SELECT %s, %s FROM %s WHERE %s = ? AND %s IS NULL AND %s = ? AND %s >= ? AND %s <= ? ORDER BY %s ASC", platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(tableName), platform.QuoteMySQLIdentifier(cfg.DeviceIDField), platform.QuoteMySQLIdentifier(cfg.DeletedAtField), platform.QuoteMySQLIdentifier(cfg.TypeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.TimeField),
	)
	rows, err := db.QueryContext(ctx, query, cfg.ExternalDeviceID, cfg.RowType, start, end)
	if err != nil {
		return 0, apperr.Wrap(apperr.KindDataSource, "query thcpn telemetry batch shard", err)
	}
	defer rows.Close()
	rowsRead := 0
	for rows.Next() {
		var timestamp time.Time
		var payload []byte
		if err := rows.Scan(&timestamp, &payload); err != nil {
			return rowsRead, apperr.Wrap(apperr.KindDataSource, "scan thcpn telemetry batch row", err)
		}
		rowsRead++
		var values map[string]json.RawMessage
		if err := json.Unmarshal(payload, &values); err != nil {
			for _, accumulator := range accumulators {
				accumulator.skipped++
			}
			continue
		}
		for _, accumulator := range accumulators {
			value, ok := parseTHCPNBatchTelemetryValue(values[accumulator.metric.Config.JSONKey])
			if !ok {
				accumulator.skipped++
				continue
			}
			point := platform.TelemetryPoint{Timestamp: timestamp, Value: value, Quality: "valid"}
			if accumulator.collector != nil {
				accumulator.collector.Add(point)
			} else if len(accumulator.points) < cap(accumulator.points) {
				accumulator.points = append(accumulator.points, point)
			}
		}
	}
	if err := rows.Err(); err != nil {
		return rowsRead, apperr.Wrap(apperr.KindDataSource, "read thcpn telemetry batch rows", err)
	}
	return rowsRead, nil
}
func parseTHCPNBatchTelemetryValue(raw json.RawMessage) (float64, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return 0, false
	}
	if raw[0] == '{' {
		var nested struct {
			Value json.RawMessage `json:"value"`
		}
		if err := json.Unmarshal(raw, &nested); err != nil || len(nested.Value) == 0 {
			return 0, false
		}
		raw = nested.Value
	}
	var text string
	if raw[0] == '"' {
		if err := json.Unmarshal(raw, &text); err != nil {
			return 0, false
		}
	} else {
		text = string(raw)
	}
	parsed, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
	if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
		return 0, false
	}
	return parsed, true
}
func supportsTHCPNTelemetryBatch(cfg thcpnLegacyBindingConfig) bool {
	return cfg.ValuePath == thcpnJSONValuePath(cfg.JSONKey) || cfg.ValuePath == thcpnJSONDirectPath(cfg.JSONKey)
}
func thcpnTelemetryBatchGroupKey(cfg thcpnLegacyBindingConfig) string {
	return fmt.Sprintf("%d\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%d",
		cfg.ExternalDeviceID, cfg.RowType, cfg.ShardStrategy, cfg.TableIndex, cfg.TableNameField, cfg.IndexStartField, cfg.IndexEndField,
		cfg.DeviceIDField, cfg.DataField, cfg.TimeField+"\x00"+cfg.TypeField+"\x00"+cfg.DeletedAtField, cfg.MaxShardTables)
}
func (r *Runtime) QueryThcpnLegacyMySQLMedia(ctx context.Context, source platform.DataSource, req platform.MediaQuery) (platform.MediaResult, error) {
	if source.Type != "mysql" {
		return platform.MediaResult{}, apperr.New(apperr.KindDataSource, "thcpn_legacy_mysql adapter requires mysql data source type")
	}
	if err := platform.ValidateMediaQuery(req); err != nil {
		return platform.MediaResult{}, err
	}
	cfg, err := parseTHCPNLegacyMediaConfig(req.Binding.AdapterConfigJSON)
	if err != nil {
		return platform.MediaResult{}, err
	}
	cfg.ShardStrategy = observationShardStrategy(req.Binding.DeviceType, req.Binding.ProductModelCode, cfg.ShardStrategy)
	db, err := r.OpenMySQL(ctx, source)
	if err != nil {
		return platform.MediaResult{}, err
	}

	shards, err := observationShardRanges(ctx, db, cfg, req.Start, req.End)
	if err != nil {
		return platform.MediaResult{}, err
	}

	total := 0
	items := make([]platform.MediaRecord, 0)
	fetchLimit := req.Page * req.PageSize
	for _, shard := range shards {
		count, err := countTHCPNShardMedia(ctx, db, shard.Name, cfg, shard.start, shard.end)
		if err != nil {
			return platform.MediaResult{}, err
		}
		total += count
		shardItems, err := queryTHCPNShardMedia(ctx, db, shard.Name, cfg, shard.start, shard.end, fetchLimit)
		if err != nil {
			return platform.MediaResult{}, err
		}
		items = append(items, shardItems...)
	}
	sort.SliceStable(items, func(i, j int) bool {
		return items[i].CapturedAt.After(items[j].CapturedAt)
	})

	offset := (req.Page - 1) * req.PageSize
	if offset >= len(items) {
		items = []platform.MediaRecord{}
	} else {
		end := offset + req.PageSize
		if end > len(items) {
			end = len(items)
		}
		items = items[offset:end]
	}
	return platform.MediaResult{Items: items, Total: total}, nil
}

// Satellite stations still write to indexed tables after the monthly cutover.
// Resolve this at read time: a model may be assigned or corrected long after
// synchronization. Never persist a model override into the underlying binding.
func observationShardStrategy(deviceType, modelCode, configured string) string {
	if configured == thcpnShardStrategyIndex || modelCode == "eco_beidou" || modelCode == "eco_tiantong" {
		return thcpnShardStrategyIndex
	}
	return thcpnShardStrategyForDeviceType(deviceType)
}

func telemetryReadConfig(binding platform.DataStreamBinding) (thcpnLegacyBindingConfig, error) {
	cfg, err := parseTHCPNLegacyTelemetryConfig(binding.AdapterConfigJSON)
	if err != nil {
		return thcpnLegacyBindingConfig{}, err
	}
	cfg.ShardStrategy = observationShardStrategy(binding.DeviceType, binding.ProductModelCode, cfg.ShardStrategy)
	return cfg, nil
}

func parseTHCPNLegacyTelemetryConfig(raw json.RawMessage) (thcpnLegacyBindingConfig, error) {
	cfg, err := parseTHCPNLegacyConfig(raw)
	if err != nil {
		return thcpnLegacyBindingConfig{}, err
	}
	if cfg.RowType == "" {
		cfg.RowType = "data"
	}
	if cfg.RowType != "data" {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "thcpn telemetry row_type must be data")
	}
	if cfg.JSONKey == "" {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "adapter_config.json_key is required")
	}
	if cfg.ValuePath == "" {
		cfg.ValuePath = thcpnJSONValuePath(cfg.JSONKey)
	}
	return cfg, nil
}
func parseTHCPNLegacyMediaConfig(raw json.RawMessage) (thcpnLegacyBindingConfig, error) {
	cfg, err := parseTHCPNLegacyConfig(raw)
	if err != nil {
		return thcpnLegacyBindingConfig{}, err
	}
	if cfg.RowType == "" {
		cfg.RowType = "image"
	}
	if cfg.RowType != "image" {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "thcpn media row_type must be image")
	}
	if cfg.ImageKey == "" {
		cfg.ImageKey = cfg.JSONKey
	}
	if cfg.ImageKey == "" {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "adapter_config.image_key is required")
	}
	if cfg.ObjectKeyPath == "" {
		cfg.ObjectKeyPath = thcpnJSONValuePath(cfg.ImageKey)
	}
	if cfg.MediaType == "" {
		cfg.MediaType = "image"
	}
	if cfg.PublicURLPrefix == "" {
		cfg.PublicURLPrefix = defaultTHCPNMediaPublicURLPrefix
	}
	return cfg, nil
}
func parseTHCPNLegacyConfig(raw json.RawMessage) (thcpnLegacyBindingConfig, error) {
	if len(raw) == 0 {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "adapter_config is required")
	}
	var cfg thcpnLegacyBindingConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "invalid thcpn adapter_config")
	}
	if cfg.ExternalDeviceID == 0 && cfg.LegacyDeviceID > 0 {
		cfg.ExternalDeviceID = cfg.LegacyDeviceID
	}
	if cfg.ExternalDeviceID <= 0 {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "adapter_config.external_device_id is required")
	}
	cfg.RowType = strings.TrimSpace(cfg.RowType)
	cfg.JSONKey = strings.TrimSpace(cfg.JSONKey)
	cfg.ImageKey = strings.TrimSpace(cfg.ImageKey)
	cfg.ValuePath = strings.TrimSpace(cfg.ValuePath)
	cfg.ObjectKeyPath = strings.TrimSpace(cfg.ObjectKeyPath)
	cfg.MediaType = strings.TrimSpace(cfg.MediaType)
	cfg.PublicURLPrefix = strings.TrimRight(strings.TrimSpace(cfg.PublicURLPrefix), "/")
	cfg.ShardStrategy = strings.TrimSpace(cfg.ShardStrategy)
	if cfg.ShardStrategy == "" {
		cfg.ShardStrategy = thcpnShardStrategyCutover
	}
	if cfg.ShardStrategy != thcpnShardStrategyCutover && cfg.ShardStrategy != thcpnShardStrategyIndex {
		return thcpnLegacyBindingConfig{}, apperr.New(apperr.KindInvalidArgument, "invalid adapter_config.shard_strategy")
	}

	cfg.TableIndex = defaultIdentifier(cfg.TableIndex, defaultTHCPNTableIndexField)
	cfg.TableNameField = defaultIdentifier(cfg.TableNameField, defaultTHCPNTableNameField)
	cfg.IndexStartField = defaultIdentifier(cfg.IndexStartField, defaultTHCPNIndexStartField)
	cfg.IndexEndField = defaultIdentifier(cfg.IndexEndField, defaultTHCPNIndexEndField)
	cfg.DeviceIDField = defaultIdentifier(cfg.DeviceIDField, defaultTHCPNDeviceIDField)
	cfg.DataField = defaultIdentifier(cfg.DataField, defaultTHCPNDataField)
	cfg.TimeField = defaultIdentifier(cfg.TimeField, defaultTHCPNTimeField)
	cfg.TypeField = defaultIdentifier(cfg.TypeField, defaultTHCPNTypeField)
	cfg.DeletedAtField = defaultIdentifier(cfg.DeletedAtField, defaultTHCPNDeletedAtField)
	cfg.IDField = defaultIdentifier(cfg.IDField, defaultTHCPNIDField)
	if cfg.MaxShardTables <= 0 {
		cfg.MaxShardTables = defaultTHCPNMaxShardTables
	}
	if err := validateTHCPNConfigIdentifiers(cfg); err != nil {
		return thcpnLegacyBindingConfig{}, err
	}
	return cfg, nil
}
func validateTHCPNConfigIdentifiers(cfg thcpnLegacyBindingConfig) error {
	fields := map[string]string{
		"adapter_config.table_index":       cfg.TableIndex,
		"adapter_config.table_name_field":  cfg.TableNameField,
		"adapter_config.index_start_field": cfg.IndexStartField,
		"adapter_config.index_end_field":   cfg.IndexEndField,
		"adapter_config.device_id_field":   cfg.DeviceIDField,
		"adapter_config.data_field":        cfg.DataField,
		"adapter_config.time_field":        cfg.TimeField,
		"adapter_config.type_field":        cfg.TypeField,
		"adapter_config.deleted_at_field":  cfg.DeletedAtField,
		"adapter_config.id_field":          cfg.IDField,
	}
	for field, value := range fields {
		if _, err := platform.RequiredIdentifier(value, field); err != nil {
			return err
		}
	}
	return nil
}
func queryTHCPNShardTables(ctx context.Context, db *sql.DB, cfg thcpnLegacyBindingConfig, start time.Time, end time.Time) ([]thcpnShardTable, error) {
	if cfg.ShardStrategy != thcpnShardStrategyIndex && useMonthlyTHCPNShards(start) {
		return monthlyTHCPNShardTables(start, end, cfg.MaxShardTables)
	}

	query := fmt.Sprintf(
		"SELECT %s FROM %s WHERE %s <= ? AND %s >= ? ORDER BY %s ASC", platform.QuoteMySQLIdentifier(cfg.TableNameField), platform.QuoteMySQLIdentifier(cfg.TableIndex), platform.QuoteMySQLIdentifier(cfg.IndexStartField), platform.QuoteMySQLIdentifier(cfg.IndexEndField), platform.QuoteMySQLIdentifier(cfg.IndexStartField),
	)
	rows, err := db.QueryContext(ctx, query, end, start)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "query thcpn shard index", err)
	}
	defer rows.Close()

	shards := make([]thcpnShardTable, 0)
	seen := map[string]struct{}{}
	for rows.Next() {
		var tableName string
		if err := rows.Scan(&tableName); err != nil {
			return nil, apperr.Wrap(apperr.KindDataSource, "scan thcpn shard index", err)
		}
		tableName = strings.TrimSpace(tableName)
		if err := validateTHCPNShardTableName(tableName); err != nil {
			return nil, err
		}
		if _, ok := seen[tableName]; ok {
			continue
		}
		seen[tableName] = struct{}{}
		shards = append(shards, thcpnShardTable{Name: tableName})
	}
	if err := rows.Err(); err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "read thcpn shard index", err)
	}
	if len(shards) > cfg.MaxShardTables {
		return nil, apperr.New(apperr.KindDataSource, "thcpn query touches too many shard tables")
	}
	return shards, nil
}
func useMonthlyTHCPNShards(start time.Time) bool {
	start = start.In(platform.LegacySourceLocation)
	year, month, day := start.Date()
	cutoverYear, cutoverMonth, cutoverDay := thcpnMonthlyShardCutoverDate.Date()
	if year != cutoverYear {
		return year > cutoverYear
	}
	if month != cutoverMonth {
		return month > cutoverMonth
	}
	return day >= cutoverDay
}
func monthlyTHCPNShardTables(start time.Time, end time.Time, maxShardTables int) ([]thcpnShardTable, error) {
	start, end = start.In(platform.LegacySourceLocation), end.In(platform.LegacySourceLocation)
	if end.Before(start) {
		return nil, apperr.New(apperr.KindInvalidArgument, "thcpn shard query end must not be before start")
	}
	if maxShardTables <= 0 {
		maxShardTables = defaultTHCPNMaxShardTables
	}

	end = end.In(start.Location())
	month := time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, start.Location())
	lastMonth := time.Date(end.Year(), end.Month(), 1, 0, 0, 0, 0, start.Location())
	shards := make([]thcpnShardTable, 0)
	for !month.After(lastMonth) {
		if len(shards) >= maxShardTables {
			return nil, apperr.New(apperr.KindDataSource, "thcpn query touches too many shard tables")
		}
		tableName := fmt.Sprintf("%s%04d%02d", thcpnMonthlyShardTablePrefix, month.Year(), month.Month())
		if err := validateTHCPNShardTableName(tableName); err != nil {
			return nil, err
		}
		shards = append(shards, thcpnShardTable{Name: tableName})
		month = month.AddDate(0, 1, 0)
	}
	return shards, nil
}
func queryTHCPNShardTelemetry(ctx context.Context, db *sql.DB, tableName string, cfg thcpnLegacyBindingConfig, start time.Time, end time.Time, limit int) (thcpnTelemetryShardResult, error) {
	var result thcpnTelemetryShardResult
	skipped, err := scanTHCPNShardTelemetry(ctx, db, tableName, cfg, start, end, limit, func(point platform.TelemetryPoint) {
		result.Points = append(result.Points, point)
	})
	result.SkippedRows = skipped
	return result, err
}
func scanTHCPNShardTelemetry(ctx context.Context, db *sql.DB, tableName string, cfg thcpnLegacyBindingConfig, start time.Time, end time.Time, limit int, add func(platform.TelemetryPoint)) (int, error) {
	directValuePath := thcpnJSONDirectPath(cfg.JSONKey)
	query := fmt.Sprintf(
		"SELECT %s, COALESCE(JSON_UNQUOTE(JSON_EXTRACT(%s, ?)), JSON_UNQUOTE(JSON_EXTRACT(%s, ?))) FROM %s WHERE %s = ? AND %s IS NULL AND %s = ? AND %s >= ? AND %s <= ? ORDER BY %s ASC", platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(tableName), platform.QuoteMySQLIdentifier(cfg.DeviceIDField), platform.QuoteMySQLIdentifier(cfg.DeletedAtField), platform.QuoteMySQLIdentifier(cfg.TypeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.TimeField),
	)
	rows, err := db.QueryContext(ctx, query, cfg.ValuePath, directValuePath, cfg.ExternalDeviceID, cfg.RowType, start, end)
	if err != nil {
		return 0, apperr.Wrap(apperr.KindDataSource, "query thcpn telemetry shard", err)
	}
	defer rows.Close()

	skippedRows := 0
	validRows := 0
	for rows.Next() {
		var point platform.TelemetryPoint
		var rawValue sql.NullString
		if err := rows.Scan(&point.Timestamp, &rawValue); err != nil {
			return 0, apperr.Wrap(apperr.KindDataSource, "scan thcpn telemetry point", err)
		}
		value, ok := parseTHCPNTelemetryValue(rawValue)
		if !ok {
			skippedRows++
			continue
		}
		point.Value = value
		point.Quality = "valid"
		add(point)
		validRows++
		if limit > 0 && validRows == limit {
			break
		}
	}
	if err := rows.Err(); err != nil {
		return 0, apperr.Wrap(apperr.KindDataSource, "read thcpn telemetry points", err)
	}
	return skippedRows, nil
}
func parseTHCPNTelemetryValue(raw sql.NullString) (float64, bool) {
	if !raw.Valid {
		return 0, false
	}
	value := strings.TrimSpace(raw.String)
	if value == "" || strings.EqualFold(value, "null") {
		return 0, false
	}
	parsed, err := strconv.ParseFloat(value, 64)
	if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
		return 0, false
	}
	return parsed, true
}
func countTHCPNShardMedia(ctx context.Context, db *sql.DB, tableName string, cfg thcpnLegacyBindingConfig, start time.Time, end time.Time) (int, error) {
	directObjectKeyPath := thcpnJSONDirectPath(cfg.ImageKey)
	query := fmt.Sprintf(
		"SELECT COUNT(*) FROM %s WHERE %s = ? AND %s IS NULL AND %s = ? AND %s >= ? AND %s <= ? AND COALESCE(JSON_EXTRACT(%s, ?), JSON_EXTRACT(%s, ?)) IS NOT NULL", platform.QuoteMySQLIdentifier(tableName), platform.QuoteMySQLIdentifier(cfg.DeviceIDField), platform.QuoteMySQLIdentifier(cfg.DeletedAtField), platform.QuoteMySQLIdentifier(cfg.TypeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(cfg.DataField),
	)
	var count int
	if err := db.QueryRowContext(ctx, query, cfg.ExternalDeviceID, cfg.RowType, start, end, cfg.ObjectKeyPath, directObjectKeyPath).Scan(&count); err != nil {
		return 0, apperr.Wrap(apperr.KindDataSource, "count thcpn media shard", err)
	}
	return count, nil
}
func queryTHCPNShardMedia(ctx context.Context, db *sql.DB, tableName string, cfg thcpnLegacyBindingConfig, start time.Time, end time.Time, limit int) ([]platform.MediaRecord, error) {
	directObjectKeyPath := thcpnJSONDirectPath(cfg.ImageKey)
	query := fmt.Sprintf(
		"SELECT CAST(%s AS CHAR), %s, COALESCE(JSON_UNQUOTE(JSON_EXTRACT(%s, ?)), JSON_UNQUOTE(JSON_EXTRACT(%s, ?))) FROM %s WHERE %s = ? AND %s IS NULL AND %s = ? AND %s >= ? AND %s <= ? AND COALESCE(JSON_EXTRACT(%s, ?), JSON_EXTRACT(%s, ?)) IS NOT NULL ORDER BY %s DESC LIMIT ?", platform.QuoteMySQLIdentifier(cfg.IDField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(tableName), platform.QuoteMySQLIdentifier(cfg.DeviceIDField), platform.QuoteMySQLIdentifier(cfg.DeletedAtField), platform.QuoteMySQLIdentifier(cfg.TypeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.TimeField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(cfg.DataField), platform.QuoteMySQLIdentifier(cfg.TimeField),
	)
	rows, err := db.QueryContext(ctx, query, cfg.ObjectKeyPath, directObjectKeyPath, cfg.ExternalDeviceID, cfg.RowType, start, end, cfg.ObjectKeyPath, directObjectKeyPath, limit)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "query thcpn media shard", err)
	}
	defer rows.Close()

	items := make([]platform.MediaRecord, 0)
	for rows.Next() {
		var item platform.MediaRecord
		var rawID string
		var objectKey sql.NullString
		if err := rows.Scan(&rawID, &item.CapturedAt, &objectKey); err != nil {
			return nil, apperr.Wrap(apperr.KindDataSource, "scan thcpn media record", err)
		}
		if !objectKey.Valid || strings.TrimSpace(objectKey.String) == "" {
			continue
		}
		item.ID = tableName + ":" + rawID
		item.ObjectKey = cfg.PublicURLPrefix + "/" + strings.TrimLeft(strings.TrimSpace(objectKey.String), "/")
		item.MediaType = cfg.MediaType
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, apperr.Wrap(apperr.KindDataSource, "read thcpn media records", err)
	}
	return items, nil
}
func validateTHCPNShardTableName(value string) error {
	if !thcpnShardTablePattern.MatchString(value) {
		return apperr.New(apperr.KindDataSource, "invalid thcpn shard table name")
	}
	return nil
}
func thcpnJSONValuePath(key string) string {
	encoded, err := json.Marshal(key)
	if err != nil {
		return "$." + key + ".value"
	}
	return "$." + string(encoded) + ".value"
}
func thcpnJSONDirectPath(key string) string {
	encoded, err := json.Marshal(key)
	if err != nil {
		return "$." + key
	}
	return "$." + string(encoded)
}
func defaultIdentifier(value string, fallback string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback
	}
	return value
}

// InspectionSampleTime checks the raw observation row, independently of
// whether any configured numeric channel could decode that row.
func (s *Service) InspectionSampleTime(ctx context.Context, id uuid.UUID, start, end time.Time) (time.Time, error) {
	ref, err := s.Queries.GetTHCPNObservationTarget(ctx, id)
	if err != nil {
		return time.Time{}, platform.MapNotFoundOrInternal(err, "thcpn device source ref not found")
	}
	source, err := s.loadTHCPNSyncDataSource(ctx, ref.DataSourceID)
	if err != nil {
		return time.Time{}, err
	}
	db, err := s.Runtime.OpenMySQL(ctx, platform.DataSourceFromSQL(source))
	if err != nil {
		return time.Time{}, err
	}
	strategy := observationShardStrategy(ref.DeviceType, ref.ProductModelCode, "")
	cfg, err := parseTHCPNLegacyConfig(thcpnTelemetryAdapterConfig(ref.ExternalDeviceID, strategy, "inspection"))
	if err != nil {
		return time.Time{}, err
	}
	shards, err := observationShardRanges(ctx, db, cfg, start, end)
	if err != nil {
		return time.Time{}, err
	}
	var latest time.Time
	for _, shard := range shards {
		query := fmt.Sprintf("SELECT MAX(ts) FROM %s WHERE device_id=? AND deleted_at IS NULL AND type='data' AND ts>=? AND ts<=?", platform.QuoteMySQLIdentifier(shard.Name))
		var at sql.NullTime
		if err = db.QueryRowContext(ctx, query, ref.ExternalDeviceID, shard.start, shard.end).Scan(&at); err != nil {
			return time.Time{}, apperr.Wrap(apperr.KindDataSource, "read THCPN raw inspection timestamp", err)
		}
		if at.Valid && at.Time.After(latest) {
			latest = at.Time
		}
	}
	return latest, nil
}
