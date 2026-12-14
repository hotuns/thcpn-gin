-- Code defaults follow the selected model. A stream override (including explicit
-- unknown) wins. Neither synchronization nor renaming a camera resets the override.
CREATE TABLE product_image_defaults (
    model_id uuid NOT NULL REFERENCES product_models(id) ON DELETE CASCADE,
    stream_code text NOT NULL CHECK (btrim(stream_code) <> ''),
    image_type text NOT NULL CHECK (image_type IN ('rgb','red','nir','thermal','other','unknown')),
    PRIMARY KEY (model_id,stream_code)
);
CREATE TABLE image_stream_settings (
    stream_id uuid PRIMARY KEY REFERENCES data_streams(id) ON DELETE CASCADE,
    image_type text CHECK (image_type IN ('rgb','red','nir','thermal','other','unknown')),
    legacy_ndvi boolean NOT NULL DEFAULT false
);
-- Snapshot only previously enabled sources. Adding a capability or another
-- camera later cannot grant the legacy exception.
INSERT INTO image_stream_settings(stream_id,legacy_ndvi)
SELECT ds.id,true FROM data_streams ds JOIN device_capabilities dc ON dc.device_id=ds.device_id
WHERE ds.type='image' AND ds.status='active' AND dc.capability_code='ndvi_processing';

CREATE VIEW device_image_sources AS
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

-- Preserve only the existing RGB tasks' original, unclassified sources.
ALTER TABLE processing_task_versions ADD COLUMN legacy_inputs boolean NOT NULL DEFAULT true;
ALTER TABLE processing_task_versions ALTER COLUMN legacy_inputs SET DEFAULT false;
ALTER TABLE processing_tasks ADD COLUMN input_issue text NOT NULL DEFAULT '';
