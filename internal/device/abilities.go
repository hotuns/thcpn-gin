package device

import (
	"context"
	"encoding/json"
	"slices"

	"github.com/google/uuid"
	"thcpn-gin/internal/imagery"
)

// Resolve all visible devices and their THCPN children together. Never combine
// two children's cameras into one device's full set of inputs.
func (s *Service) attachAbilities(ctx context.Context, items []Device, ids []uuid.UUID, index map[uuid.UUID]int) error {
	rows, err := s.db.Query(ctx, `
 WITH targets AS (
  SELECT unnest($1::uuid[]) AS id
 ), owners AS (
  SELECT id AS owner,id FROM targets
  UNION ALL
  SELECT r.parent_device_id,r.child_device_id FROM device_relations r JOIN targets t ON t.id=r.parent_device_id
  WHERE r.relation_type='gateway_node' AND r.status='active'
 )
 SELECT o.owner,i.device_id,i.id,i.image_type,i.legacy_ndvi
 FROM owners o JOIN device_image_sources i ON i.device_id=o.id WHERE i.status='active'
 ORDER BY o.owner,i.device_id,i.code`, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	sources := map[uuid.UUID]map[uuid.UUID][]imagery.Source{}
	for rows.Next() {
		var owner, id uuid.UUID
		var src imagery.Source
		if err = rows.Scan(&owner, &id, &src.ID, &src.Type, &src.LegacyNDVI); err != nil {
			return err
		}
		if sources[owner] == nil {
			sources[owner] = map[uuid.UUID][]imagery.Source{}
		}
		sources[owner][id] = append(sources[owner][id], src)
		d := &items[index[owner]]
		if id == owner && !slices.Contains(d.Capture, src.Type) {
			d.Capture = append(d.Capture, src.Type)
		}
	}
	if err = rows.Err(); err != nil || len(sources) == 0 {
		return err
	}
	plans, err := s.db.Query(ctx, `SELECT p.id,p.name,v.processor_code,v.processor_manifest_json FROM processing_plans p
 JOIN processing_plan_versions v ON v.plan_id=p.id AND v.version=p.published_version
 JOIN processing_processors a ON a.code=v.processor_code AND a.version=v.processor_version AND a.enabled
 WHERE p.status='published' ORDER BY p.name,p.id`)
	if err != nil {
		return err
	}
	defer plans.Close()
	for plans.Next() {
		var name, code string
		var planID uuid.UUID
		var raw json.RawMessage
		if err = plans.Scan(&planID, &name, &code, &raw); err != nil {
			return err
		}
		r := imagery.Requirements(code, raw)
		if len(r.Slots) == 0 {
			continue
		}
		for owner, devices := range sources {
			item := &items[index[owner]]
			for id, streams := range devices {
				match := r.Match(id, name, streams)
				match.PlanID = planID
				if len(match.Streams) > 0 {
					item.ProcessingOptions = append(item.ProcessingOptions, match)
				}
			}
		}
	}
	return plans.Err()
}

func deriveAbilities(d *Device, measurement, location, video bool) {
	d.Capture = []string{}
	d.Operations = []string{}
	d.ProcessingOptions = []imagery.Option{}
	if measurement && d.SourceFamily == "lorawan_v2" {
		d.Capture = append(d.Capture, "node_telemetry")
	} else if measurement {
		d.Capture = append(d.Capture, "telemetry")
	}
	if location {
		d.Capture = append(d.Capture, "location")
	}
	if d.DeviceType == "camera" && video {
		d.Capture = append(d.Capture, "video_stream")
	}
	for _, code := range d.Features {
		switch code {
		case "sampling", "sensor_config", "logs", "nodes":
			d.Operations = append(d.Operations, code)
		}
	}
	if d.SourceFamily == "thcpn" && slices.Contains(d.Features, "media") && slices.Contains(d.Features, "sensor_config") {
		d.Operations = append(d.Operations, "camera_config")
	}
	for _, code := range []string{"firmware_update", "calibratable"} {
		if hasCapability(d.Capabilities, code) {
			d.Operations = append(d.Operations, code)
		}
	}
}
