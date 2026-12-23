package thcpn

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/db/sqlc"
)

// A presentation-only change must never run the source sync upsert: that would
// also change binding status, snapshots and unrelated stream assignments.
func (s *Service) updatePlatformMetrics(ctx context.Context, input platform.UpdateDeviceConfigInput, source uuid.UUID,
	native thcpnExternalConfig, meta configMetadata, changed, cameras []string, audit platform.ConfigAudit) (platform.UpdateDeviceConfigResult, error) {
	result := platform.UnchangedDeviceConfigResult(input.DeviceID, source, thcpnDeviceConfigFromExternal(native), audit)
	tx, err := s.DB.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "begin platform metric update", err)
	}
	defer tx.Rollback(context.Background())
	q := s.Queries.WithTx(tx)
	if len(changed)+len(cameras) > 0 {
		if err := meta.save(ctx, q); err != nil {
			return result, err
		}
		// Resolve fallbacks with the same rules as a later full source sync.
		specs, err := meta.streamSpecs(native, "standalone")
		if err != nil {
			return result, err
		}
		// Code can be suffixed when a camera and a metric share a key.
		// Resolve against the same ordered stream specs as full reconciliation.
		targets := make(map[[2]string]bool, len(changed)+len(cameras))
		for _, key := range changed {
			targets[[2]string{"telemetry", key}] = true
		}
		for _, key := range cameras {
			targets[[2]string{"image", key}] = true
		}
		labels := make(map[string]map[string]string, len(targets))
		for _, spec := range specs {
			if !targets[[2]string{spec.Type, spec.JSONKey}] {
				continue
			}
			row := map[string]string{"type": spec.Type, "key": spec.JSONKey}
			labels[spec.Code] = row
			fields := meta.Fields[spec.JSONKey]
			if spec.Type == "image" {
				if fields.Camera["name"] != nil || fields.Camera["desc"] != nil {
					row["name"] = spec.Name
				}
				continue
			}
			if fields.Info["name"] != nil || fields.Sensor["desc"] != nil {
				row["name"] = spec.Name
			}
			if fields.Info["unit"] != nil {
				row["unit"] = spec.Unit
			}
		}
		rows, err := q.UpdateTHCPNMetricLabels(ctx, sqlc.UpdateTHCPNMetricLabelsParams{SourceRefID: meta.RefID, Labels: platform.MustJSON(labels)})
		if err != nil {
			return result, platform.MapWriteError(err, "save THCPN stream labels")
		}
		if len(labels) != len(targets) || len(rows) != len(targets) {
			return result, apperr.New(apperr.KindConflict, "指标或图片通道与当前数据流不匹配，请先同步平台配置后重试")
		}
		for _, row := range rows {
			result.DataStreams = append(result.DataStreams, platform.SyncedDataStreamFromSQL(row))
		}
	}
	if len(input.Observations) > 0 {
		rows, err := q.ListDataStreamsByDevice(ctx, input.DeviceID)
		if err != nil {
			return result, err
		}
		var streams []platform.SyncedDataStream
		for _, row := range rows {
			if row.Status == "active" {
				streams = append(streams, platform.SyncedDataStreamFromSQL(row))
			}
		}
		if err := applyDefaults(ctx, tx, streams, input.Observations); err != nil {
			return result, err
		}
		result.Audit.ChangedSections = append(result.Audit.ChangedSections, "observations")
	}
	if err := tx.Commit(ctx); err != nil {
		return result, platform.MapWriteError(err, "commit THCPN metric update")
	}
	result.WriteState.Platform = "synced"
	return result, nil
}

// The workspace operation log need not contain the actual capture config.
func configFingerprint(sections ...json.RawMessage) string {
	hash := sha256.New()
	for _, section := range sections {
		var v any
		if decodeConfig(section, &v) != nil {
			return ""
		}
		_ = json.NewEncoder(hash).Encode(v)
	}
	return fmt.Sprintf("%x", hash.Sum(nil))
}

func recoverMetadata(ctx context.Context, q *sqlc.Queries, source, device uuid.UUID, c thcpnExternalConfig) error {
	raw, err := q.PendingTHCPNMetadata(ctx, sqlc.PendingTHCPNMetadataParams{DeviceID: &device, DataSourceID: source,
		ConfigID: c.ID, Fingerprint: configFingerprint(c.Data, c.Image, c.Control)})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var pending configMetadata
	if err := decodeConfig(raw, &pending); err != nil {
		return err
	}
	current, err := loadMetadata(ctx, q, source, device, c.DeviceID)
	if err != nil {
		return err
	}
	if current.RefID != pending.RefID {
		return metadataConflict()
	}
	if reflect.DeepEqual(current.Fields, pending.Fields) {
		return nil
	}
	if current.Revision != pending.Revision {
		return metadataConflict()
	}
	return pending.save(ctx, q)
}
