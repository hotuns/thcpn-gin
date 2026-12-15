-- Keep model definitions dormant for rollback. Freeze only effective defaults.
ALTER TABLE image_stream_settings ADD COLUMN frozen_default boolean NOT NULL DEFAULT false, ADD COLUMN review_required boolean NOT NULL DEFAULT false,
    ADD COLUMN paired_nir_id uuid REFERENCES data_streams(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX image_one_red_per_nir ON image_stream_settings(paired_nir_id) WHERE paired_nir_id IS NOT NULL;
INSERT INTO image_stream_settings(stream_id,image_type,review_required,frozen_default)
SELECT id,image_type,true,true FROM device_image_sources WHERE image_type_source='model'
ON CONFLICT(stream_id) DO UPDATE SET image_type=excluded.image_type,review_required=true,frozen_default=true;

CREATE OR REPLACE VIEW device_image_sources AS
WITH cameras AS NOT MATERIALIZED (
SELECT ds.id,ds.device_id,ds.code,ds.status,
       COALESCE(i.image_type,'unknown') AS image_type,
       CASE WHEN i.image_type IS NOT NULL THEN 'stream'
            ELSE 'unknown' END AS image_type_source,
       COALESCE(i.legacy_ndvi,false) AND i.image_type IS NULL AS legacy_ndvi
FROM data_streams ds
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


CREATE FUNCTION flag_camera_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE image_stream_settings SET review_required=true, paired_nir_id=NULL
    WHERE stream_id=NEW.id OR paired_nir_id=NEW.id;
    RETURN NEW;
END $$;
CREATE TRIGGER review_camera_change AFTER UPDATE OF name,code,status,type ON data_streams
FOR EACH ROW WHEN (OLD.type='image' AND
    (OLD.name,OLD.code,OLD.status,OLD.type) IS DISTINCT FROM (NEW.name,NEW.code,NEW.status,NEW.type))
EXECUTE FUNCTION flag_camera_change();

-- A replacement can keep the same display name and key. Ignore schedule-only changes.
CREATE FUNCTION flag_camera_port_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_images jsonb;
BEGIN
    IF NEW.adapter_code <> 'thcpn_legacy_mysql' OR jsonb_typeof(NEW.image_json) <> 'array' THEN
        RETURN NEW;
    END IF;
    SELECT image_json INTO previous_images FROM device_config_snapshots
    WHERE device_id=NEW.device_id ORDER BY synced_at DESC, external_config_id DESC LIMIT 1;
    IF previous_images IS NULL OR previous_images=NEW.image_json OR jsonb_typeof(previous_images)<>'array' THEN
        RETURN NEW;
    END IF;
    WITH changed AS (
        SELECT ds.id FROM data_streams ds
        JOIN jsonb_array_elements(previous_images) a ON btrim(a->>'key')=ds.code
        JOIN jsonb_array_elements(NEW.image_json) b ON btrim(b->>'key')=ds.code
        WHERE ds.device_id=NEW.device_id AND ds.type='image' AND
          (a->'port',a->'port_num',a->'port_nums',a->'sensorType') IS DISTINCT FROM
          (b->'port',b->'port_num',b->'port_nums',b->'sensorType')
    )
    UPDATE image_stream_settings SET review_required=true, paired_nir_id=NULL
    WHERE stream_id IN (SELECT id FROM changed) OR paired_nir_id IN (SELECT id FROM changed);
    RETURN NEW;
END $$;
CREATE TRIGGER review_camera_port BEFORE INSERT OR UPDATE OF image_json ON device_config_snapshots
FOR EACH ROW EXECUTE FUNCTION flag_camera_port_change();
