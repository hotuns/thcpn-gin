-- name: GetTHCPNConfigMetadata :one
SELECT r.id AS source_ref_id, COALESCE(m.revision,0)::bigint AS revision,
       COALESCE(m.fields, '{}'::jsonb)::jsonb AS fields
FROM device_source_refs r
LEFT JOIN thcpn_config_metadata m ON m.source_ref_id=r.id
WHERE r.device_id=$1 AND r.data_source_id=$2 AND r.external_key=$3
  AND r.adapter_code='thcpn_legacy_mysql' AND r.status='active';

-- name: SaveTHCPNConfigMetadata :one
INSERT INTO thcpn_config_metadata (source_ref_id, fields)
SELECT r.id, sqlc.arg(fields)::jsonb
FROM device_source_refs r
WHERE r.id=sqlc.arg(source_ref_id) AND r.status='active' AND r.adapter_code='thcpn_legacy_mysql'
  AND (sqlc.arg(expected_revision)::bigint=0 OR EXISTS (
    SELECT FROM thcpn_config_metadata m WHERE m.source_ref_id=r.id AND m.revision=sqlc.arg(expected_revision)
  ))
ON CONFLICT (source_ref_id) DO UPDATE
SET fields=EXCLUDED.fields, revision=thcpn_config_metadata.revision+1, updated_at=now()
WHERE thcpn_config_metadata.revision=sqlc.arg(expected_revision)
RETURNING revision;

-- name: UpdateTHCPNMetricLabels :many
UPDATE data_streams AS ds
SET name=COALESCE(sqlc.arg(labels)::jsonb->ds.code->>'name',ds.name),
    unit=CASE WHEN (sqlc.arg(labels)::jsonb->ds.code) ? 'unit'
              THEN NULLIF(sqlc.arg(labels)::jsonb->ds.code->>'unit','') ELSE ds.unit END,
    updated_at=now()
FROM device_source_refs r
WHERE r.id=sqlc.arg(source_ref_id) AND r.status='active' AND ds.device_id=r.device_id
  AND sqlc.arg(labels)::jsonb ? ds.code AND ds.type=sqlc.arg(labels)::jsonb->ds.code->>'type' AND ds.status='active'
  AND EXISTS (SELECT 1 FROM data_stream_bindings b
      WHERE b.data_stream_id=ds.id AND b.data_source_id=r.data_source_id
        AND b.adapter_code=r.adapter_code AND b.status='active'
        AND ((ds.type='telemetry' AND b.payload_type='columns'
              AND b.adapter_config_json->>'json_key'=sqlc.arg(labels)::jsonb->ds.code->>'key')
          OR (ds.type='image' AND b.payload_type='media'
              AND b.adapter_config_json->>'image_key'=sqlc.arg(labels)::jsonb->ds.code->>'key'))
        AND b.adapter_config_json->>'external_device_id'=r.external_key)
RETURNING ds.id, ds.device_id, ds.code, ds.name, ds.type, ds.unit, ds.status, ds.created_by,
          ds.created_at, ds.updated_at, ds.created_by_type, ds.purpose;

-- name: PendingTHCPNMetadata :one
SELECT (request->'platform_metrics')::jsonb AS metadata
FROM source_operations
WHERE device_id=$1 AND data_source_id=$2 AND kind='config_update'
  AND status IN ('partial','unknown','running')
  AND request ? 'platform_metrics'
  AND request->>'config_fingerprint'=sqlc.arg(fingerprint)::text
  AND (request->>'expected_config_id')::bigint < sqlc.arg(config_id)::bigint
ORDER BY created_at DESC LIMIT 1;
