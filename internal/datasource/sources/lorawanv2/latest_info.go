package lorawanv2

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"thcpn-gin/internal/datasource/platform"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/db/sqlc"
)

// Latest information is independent of the history query window. Keep the
// upstream record (including BSON dates and ICCID leading zeros) unchanged.
func (s *Service) ReadLatestGatewayInfo(ctx context.Context, id uuid.UUID) (json.RawMessage, error) {
	ref, err := s.LoRaWANV2GatewayForDevice(ctx, id)
	if err != nil {
		return nil, err
	}
	payload, err := s.LoRaWANV2Request(ctx, ref.DataSourceID, http.MethodGet, "/device/"+url.PathEscape(ref.GatewaySN)+"/info", nil, nil)
	if err != nil {
		return nil, err
	}
	var record map[string]json.RawMessage
	if err := json.Unmarshal(payload, &record); err != nil {
		return nil, apperr.New(apperr.KindDataSource, "invalid latest gateway information")
	}
	return payload, nil
}

// Add platform history identities without changing the source record fields.
func (s *Service) ReadGatewayStatusInfo(ctx context.Context, id uuid.UUID) (json.RawMessage, error) {
	raw, err := s.ReadLatestGatewayInfo(ctx, id)
	if err != nil {
		return nil, err
	}
	var record map[string]json.RawMessage
	if err := json.Unmarshal(raw, &record); err != nil {
		return nil, err
	}
	if record == nil {
		return raw, nil
	}
	rows, err := s.Queries.ListLoRaWANV2GatewayStatusStreams(ctx, sqlc.ListLoRaWANV2GatewayStatusStreamsParams{DeviceID: id})
	if err != nil {
		return nil, err
	}
	ids := map[string]uuid.UUID{}
	for _, row := range rows {
		ids[row.Metric] = row.ID
	}
	record["history_stream_ids"], _ = json.Marshal(ids)
	return json.Marshal(record)
}

// Battery and CSQ are known protocol fields. The presence of a recent report
// is not required to register their history, and disabled bindings stay disabled.
func missingGatewayStatusSpecs(ctx context.Context, q *sqlc.Queries, ref LoRaWANV2GatewayRef) ([]loraWANV2StreamSpec, error) {
	existing, err := q.ListLoRaWANV2GatewayStatusStreams(ctx, sqlc.ListLoRaWANV2GatewayStatusStreamsParams{
		DeviceID: ref.DeviceID, IncludeInactive: true,
	})
	if err != nil {
		return nil, err
	}
	registered := make(map[string]bool, len(existing))
	for _, stream := range existing {
		registered[stream.Metric] = true
	}
	var specs []loraWANV2StreamSpec
	for _, metric := range []string{"battery", "cell"} {
		if !registered[metric] {
			specs = append(specs, loraWANV2MetricSpec(ref.GatewaySN, nil, metric, loraWANV2GatewayMetricUnits[metric], ""))
		}
	}
	return specs, nil
}

func (s *Service) ReadOperationalStatus(ctx context.Context, id uuid.UUID, cutoff *time.Time) (platform.OperationalStatus, error) {
	result := platform.OperationalStatus{Connection: "unknown"}
	conn, connErr := s.ReadGatewayConnection(ctx, id)
	if connErr == nil {
		result.Connection = conn.State
		result.CheckedAt = &conn.CheckedAt
		if cutoff == nil || conn.LastReceivedAt != nil && !conn.LastReceivedAt.Before(*cutoff) {
			result.LastReceivedAt = conn.LastReceivedAt
		}
	}
	raw, err := s.ReadLatestGatewayInfo(ctx, id)
	if err != nil {
		return result, err
	}
	var row map[string]json.RawMessage
	if json.Unmarshal(raw, &row) != nil {
		return result, apperr.New(apperr.KindDataSource, "invalid gateway info")
	}
	if row == nil {
		return result, connErr
	}
	ts, err := loraWANV2Timestamp(row["ts"])
	if err != nil {
		return result, apperr.New(apperr.KindDataSource, "invalid gateway timestamp")
	}
	if cutoff != nil && ts.Before(*cutoff) {
		return result, nil
	}
	result.SampledAt = &ts
	if v, ok := loraWANV2Number(row["battery"]); ok {
		result.Battery = &v
	}
	if v, ok := loraWANV2Number(row["cell"]); ok && v >= 0 && v <= 31 {
		result.CSQ = &v
	}
	return result, nil
}
