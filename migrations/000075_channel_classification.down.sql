DROP TRIGGER review_camera_port ON device_config_snapshots;
DROP FUNCTION flag_camera_port_change();
DROP TRIGGER review_camera_change ON data_streams;
DROP FUNCTION flag_camera_change();
-- Keep manually confirmed values and restore inherited values where unchanged.
UPDATE image_stream_settings i SET image_type=NULL FROM data_streams ds JOIN devices d ON ds.device_id=d.id
JOIN product_image_defaults m ON m.model_id=d.product_model_id AND m.stream_code=ds.code
WHERE i.stream_id=ds.id AND i.frozen_default AND i.image_type=m.image_type;
ALTER TABLE image_stream_settings DROP COLUMN frozen_default,DROP COLUMN paired_nir_id, DROP COLUMN review_required;
CREATE OR REPLACE VIEW device_image_sources AS
WITH cameras AS NOT MATERIALIZED (
SELECT ds.id,ds.device_id,ds.code,ds.status,
       COALESCE(i.image_type,m.image_type,'unknown') AS image_type,
       CASE WHEN i.image_type IS NOT NULL THEN 'stream'
            WHEN m.image_type IS NOT NULL THEN 'model' ELSE 'unknown' END AS image_type_source,
       COALESCE(i.legacy_ndvi,false) AND i.image_type IS NULL AND m.image_type IS NULL AS legacy_ndvi
FROM data_streams ds JOIN devices d ON d.id=ds.device_id
LEFT JOIN product_image_defaults m ON m.model_id=d.product_model_id AND m.stream_code=ds.code
LEFT JOIN image_stream_settings i ON i.stream_id=ds.id
WHERE ds.type='image'
)
SELECT c.id,c.device_id,c.code,c.status,c.image_type,c.image_type_source,
       CASE WHEN c.legacy_ndvi THEN NOT EXISTS (
           SELECT 1 FROM cameras known
           WHERE known.device_id=c.device_id AND known.image_type IN ('red','nir')
           HAVING count(DISTINCT known.image_type)=2
       ) ELSE false END AS legacy_ndvi
FROM cameras c;
