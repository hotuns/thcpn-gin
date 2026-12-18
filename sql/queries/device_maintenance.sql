-- name: DeviceMaintenanceDeletionPending :one
SELECT EXISTS (
    SELECT 1 FROM source_operations
    WHERE kind = 'device_delete' AND request->>'asset' = sqlc.arg(asset)::text
      AND status IN ('running', 'partial', 'unknown')
);

-- name: CreateDeviceMaintenance :one
INSERT INTO device_maintenance_records (id, device_id, maintained_at, content, recorded_by, recorder_name, image_keys, kind, outcome, engineer_id, engineer_name, event_ids)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
RETURNING id, device_id, maintained_at, content, recorded_by, recorder_name, created_at, kind, outcome, engineer_id, engineer_name, event_ids,
          cardinality(image_keys)::integer AS image_count;

-- name: CountDeviceMaintenance :one
SELECT count(r.id) AS total
FROM devices d LEFT JOIN device_maintenance_records r ON r.device_id = d.id
WHERE d.id = $1 GROUP BY d.id;

-- name: ListDeviceMaintenance :many
SELECT id, device_id, maintained_at, content, recorded_by, recorder_name, created_at, kind, outcome, engineer_id, engineer_name, event_ids,
       cardinality(image_keys)::integer AS image_count
FROM device_maintenance_records WHERE device_id = $1
ORDER BY maintained_at DESC, created_at DESC, id DESC
LIMIT $2 OFFSET $3;

-- name: GetDeviceMaintenanceImage :one
SELECT image_keys[sqlc.arg(image_number)::int]::text AS object_key
FROM device_maintenance_records
WHERE device_id = sqlc.arg(device_id) AND id = sqlc.arg(record_id)
  AND sqlc.arg(image_number)::int BETWEEN 1 AND cardinality(image_keys);
