-- Add the product catalog, physical node models and site profiles alongside the v64 fields.

CREATE TABLE product_series (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name_zh text NOT NULL,
    name_en text NOT NULL DEFAULT '',
    business_type text NOT NULL CHECK (business_type IN ('standalone', 'network', 'carbon', 'camera')),
    target_kind text NOT NULL DEFAULT 'device' CHECK (target_kind IN ('device', 'node')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    sort_order integer NOT NULL DEFAULT 0,
    system_defined boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE product_series IS '产品系列目录，定义用户端业务分类（standalone/network/carbon/camera）与归属对象类型（device/node）。';
COMMENT ON COLUMN product_series.business_type IS '用户端展示分类稳定编码：standalone（独立站）、network（组网站）、carbon（碳汇站）、camera（视频站）。';
COMMENT ON COLUMN product_series.target_kind IS '归属对象类型：device（主设备/网关/相机）或 node（LoRaWAN 物理子节点）。';

CREATE INDEX product_series_catalog_idx
    ON product_series (business_type, target_kind, status, sort_order, name_zh);

CREATE TABLE product_models (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    series_id uuid NOT NULL REFERENCES product_series(id) ON DELETE RESTRICT,
    code text NOT NULL UNIQUE,
    name_zh text NOT NULL,
    name_en text NOT NULL DEFAULT '',
    source_family text NOT NULL CHECK (source_family IN ('thcpn', 'lorawan_v2', 'carbon', 'camera')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    sort_order integer NOT NULL DEFAULT 0,
    system_defined boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE product_models IS '具体产品型号目录，关联所属产品系列并标注后台数据接入协议族（source_family）。';
COMMENT ON COLUMN product_models.source_family IS '后台数据接收服务协议族：thcpn、lorawan_v2、carbon、camera。';

CREATE INDEX product_models_series_idx
    ON product_models (series_id, status, sort_order, name_zh);

CREATE INDEX product_models_source_family_idx
    ON product_models (source_family, status, sort_order, name_zh);

-- Start the new catalog from the approved list. An explicit down/up restores
-- the edited catalog instead, including deleted seeds and existing model UUIDs.
INSERT INTO product_series (code, name_zh, name_en, business_type, target_kind, status, sort_order, system_defined)
SELECT seed.* FROM (VALUES
    ('eco_station', '全自动生态定位观测站', 'Automatic Ecological Positioning Station', 'standalone', 'device', 'active', 10, true),
    ('phenology_station', '物候自动观测站', 'Automatic Phenology Station', 'standalone', 'device', 'active', 20, true),
    ('lai_meter', '叶面积指数自动观测仪', 'Automatic LAI Meter', 'standalone', 'device', 'active', 30, true),
    ('root_growth_meter', '植物根系生长自动观测仪', 'Automatic Root Growth Monitor', 'standalone', 'device', 'active', 40, true),
    ('micro_weather_station', '微型气象站', 'Micro Weather Station', 'standalone', 'device', 'active', 50, true),
    ('wind_erosion_system', '自动风蚀观测系统', 'Automatic Wind Erosion System', 'standalone', 'device', 'active', 60, true),
    ('water_quality_station', '水质监测站', 'Water Quality Monitoring Station', 'standalone', 'device', 'active', 70, true),
    ('carbon_flux_system', '碳汇测定系统', 'Carbon Flux Measurement System', 'carbon', 'device', 'active', 80, true),
    ('network_gateway', '组网网关', 'Network Gateway', 'network', 'device', 'active', 90, true),
    ('tree_radial_growth', '树木径向生长自动观测仪', 'Automatic Tree Radial Growth Monitor', 'network', 'node', 'active', 100, true),
    ('micro_env_logger', '环境微气象监测系统', 'Micro-Environment Meteorological Monitoring System', 'network', 'node', 'active', 110, true),
    ('sap_flow_system', '树干液流测量系统', 'Sap Flow Measurement System', 'network', 'node', 'active', 120, true)
) AS seed
WHERE to_regnamespace('ieswatch_0065_rollback') IS NULL;

INSERT INTO product_models (series_id, code, name_zh, name_en, source_family, status, sort_order, system_defined)
SELECT ps.id, v.code, v.name_zh, v.name_en, v.source_family, 'active', v.sort_order, true
FROM (
    VALUES
        ('eco_station', 'zc500', 'ZC500', 'ZC500', 'thcpn', 10),
        ('eco_station', 'zc300', 'ZC300', 'ZC300', 'thcpn', 20),
        ('eco_station', 'zc600', 'ZC600', 'ZC600', 'thcpn', 30),
        ('eco_station', 'zc900', 'ZC900', 'ZC900', 'thcpn', 40),
        ('eco_station', 'eco_tiantong', '天通版', 'Tiantong Edition', 'thcpn', 50),
        ('eco_station', 'eco_beidou', '北斗版', 'BeiDou Edition', 'thcpn', 60),
        ('phenology_station', 'fotocam', 'FotoCam', 'FotoCam', 'thcpn', 10),
        ('lai_meter', 'lai300', 'LAI300', 'LAI300', 'thcpn', 10),
        ('root_growth_meter', 'rz300', 'RZ300', 'RZ300', 'thcpn', 10),
        ('micro_weather_station', 'tw100', 'TW100', 'TW100', 'thcpn', 10),
        ('micro_weather_station', 'tw200', 'TW200', 'TW200', 'thcpn', 20),
        ('wind_erosion_system', 'fs800', 'FS800', 'FS800', 'thcpn', 10),
        ('water_quality_station', 'sf60', 'SF60浮漂水质', 'SF60 Buoy Water Quality', 'thcpn', 10),
        ('water_quality_station', 'sa60', 'SA60岸基水质', 'SA60 Shore-Based Water Quality', 'thcpn', 20),
        ('carbon_flux_system', 'lm_flux', 'LM-FLUX涡度相关式碳汇测定系统', 'LM-FLUX Eddy Covariance Carbon Flux System', 'thcpn', 10),
        ('carbon_flux_system', 'mcs40', 'MCS40多通道静态箱碳汇观测系统', 'MCS40 Multi-Channel Static Chamber System', 'carbon', 20),
        ('carbon_flux_system', 'cs50', 'CS50静态箱碳汇观测系统', 'CS50 Static Chamber Carbon Flux System', 'carbon', 30),
        ('network_gateway', 'gt100', 'GT100', 'GT100', 'thcpn', 10),
        ('network_gateway', 'gt200', 'GT200', 'GT200', 'lorawan_v2', 20),
        ('tree_radial_growth', 'lr100', 'LR100', 'LR100', 'lorawan_v2', 10),
        ('tree_radial_growth', 'lr200', 'LR200', 'LR200', 'lorawan_v2', 20),
        ('micro_env_logger', 'lsth102', 'LSTH102土壤温湿度记录仪', 'LSTH102 Soil Temperature & Moisture Logger', 'lorawan_v2', 10),
        ('micro_env_logger', 'lath203', 'LATH203大气温湿光记录仪', 'LATH203 Air Temp/Humidity/Light Logger', 'lorawan_v2', 20),
        ('micro_env_logger', 'asms403', 'ASMS403空气-土壤温湿度记录仪', 'ASMS403 Air-Soil Temp & Moisture Logger', 'lorawan_v2', 30),
        ('micro_env_logger', 'lfi100', 'LFI100微环境远红外记录仪', 'LFI100 Micro-Environment Far-Infrared Logger', 'lorawan_v2', 40),
        ('sap_flow_system', 'ls100', 'LS100', 'LS100', 'lorawan_v2', 10)
) AS v(series_code, code, name_zh, name_en, source_family, sort_order)
JOIN product_series ps ON ps.code = v.series_code;

-- The v64 API still reads product_term_id while releases switch. Its UUIDs
-- belong to the old dictionary, independently of the new catalog.
ALTER TABLE devices
    ADD COLUMN product_model_id uuid REFERENCES product_models(id) ON DELETE RESTRICT;

COMMENT ON COLUMN devices.product_model_id IS '设备产品型号（product_models.id），设备固有属性，不从样地继承。';

CREATE INDEX devices_product_model_idx
    ON devices (product_model_id)
    WHERE product_model_id IS NOT NULL;

ALTER TABLE lorawan_physical_nodes
    ADD COLUMN product_model_id uuid REFERENCES product_models(id) ON DELETE RESTRICT;

COMMENT ON COLUMN lorawan_physical_nodes.product_model_id IS 'LoRaWAN 物理节点产品型号（product_models.id，target_kind=node 且 source_family=lorawan_v2）。';

CREATE INDEX lorawan_physical_nodes_product_model_idx
    ON lorawan_physical_nodes (product_model_id)
    WHERE product_model_id IS NOT NULL;

CREATE TABLE site_profiles (
    site_id uuid PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    ecosystem_term_id uuid REFERENCES device_taxonomy_terms(id) ON DELETE RESTRICT,
    altitude_m double precision,
    updated_by uuid,
    updated_actor_type text CHECK (updated_actor_type IS NULL OR updated_actor_type IN ('user', 'system_admin')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE site_profiles IS '样地扩展资料（1:1 附属于 sites），保存生态分类、海拔及后续扩展样地档案字段。';
COMMENT ON COLUMN site_profiles.ecosystem_term_id IS '样地生态分类词条（kind=ecosystem），归属设备默认继承。';
COMMENT ON COLUMN site_profiles.altitude_m IS '样地海拔（米）。';

CREATE INDEX site_profiles_ecosystem_term_idx
    ON site_profiles (ecosystem_term_id)
    WHERE ecosystem_term_id IS NOT NULL;

-- Hold off writes from the still-running v64 API until the backfill and both
-- compatibility triggers are installed. Only the reviewed field revisions are reset.
LOCK TABLE sites IN SHARE ROW EXCLUSIVE MODE;

UPDATE devices
SET product_term_id = NULL
WHERE id = 'c91ea908-ab17-4f18-81ed-7f5b7ccc8e90'
  AND asset_no = 'ZC-00015380'
  AND product_term_id = '274f136f-47c7-48d1-9505-16234a3844b9'
  AND updated_at = '2026-11-29 08:19:01.622540+00'
  AND to_regnamespace('ieswatch_0065_rollback') IS NULL;

UPDATE sites AS s
SET ecosystem_term_id = NULL
FROM (VALUES
    ('2fb66151-e9ee-4cba-ba66-0c29ab41cd00'::uuid, '2026-08-31 06:36:37.075392+00'::timestamptz),
    ('6e8bd0f9-8774-44b2-b779-bfc225fc8299',       '2026-08-30 08:51:58.622583+00'),
    ('ac8bfe8f-8ac0-4b0f-aa4f-c75b42e9cd52',       '2026-08-27 08:14:10.387698+00')
) AS reviewed(site_id, updated_at)
WHERE s.id = reviewed.site_id AND s.updated_at = reviewed.updated_at
  AND s.ecosystem_term_id = '135fb926-9935-4946-bf7f-9865e326f018'
  AND to_regnamespace('ieswatch_0065_rollback') IS NULL;

INSERT INTO site_profiles (site_id, ecosystem_term_id, altitude_m, created_at, updated_at)
SELECT id, ecosystem_term_id, altitude_m, created_at, updated_at
FROM sites
WHERE ecosystem_term_id IS NOT NULL OR altitude_m IS NOT NULL;

-- A database downgrade parks v65-only data outside the v64 application schema.
-- Restore by immutable asset ID. Sites edited during a downgrade keep the v64 values.
DO $restore$
BEGIN
    IF to_regnamespace('ieswatch_0065_rollback') IS NOT NULL THEN
        INSERT INTO product_series SELECT * FROM ieswatch_0065_rollback.product_series;
        INSERT INTO product_models SELECT * FROM ieswatch_0065_rollback.product_models;
        UPDATE devices d SET product_model_id = r.product_model_id
        FROM ieswatch_0065_rollback.device_models r WHERE d.id = r.id;
        UPDATE lorawan_physical_nodes n SET product_model_id = r.product_model_id
        FROM ieswatch_0065_rollback.node_models r WHERE n.id = r.id;

        INSERT INTO site_profiles
        SELECT old.* FROM ieswatch_0065_rollback.site_profiles old JOIN sites s ON s.id = old.site_id
        WHERE (s.ecosystem_term_id, s.altitude_m) IS NOT DISTINCT FROM (old.ecosystem_term_id, old.altitude_m)
        ON CONFLICT (site_id) DO UPDATE SET
            updated_by = EXCLUDED.updated_by, updated_actor_type = EXCLUDED.updated_actor_type,
            created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at;

        DROP TABLE ieswatch_0065_rollback.device_models, ieswatch_0065_rollback.node_models,
                   ieswatch_0065_rollback.product_models, ieswatch_0065_rollback.product_series,
                   ieswatch_0065_rollback.site_profiles;
        DROP SCHEMA ieswatch_0065_rollback;
    END IF;
END
$restore$;

-- During the rollout and an application rollback, v64 writes sites and v65
-- writes site_profiles. Compare values, including NULL, before mirroring a write.
CREATE FUNCTION mirror_legacy_site_profile() RETURNS trigger LANGUAGE plpgsql AS $mirror$
DECLARE
    current_ecosystem uuid;
    current_altitude double precision;
BEGIN
    SELECT ecosystem_term_id, altitude_m INTO current_ecosystem, current_altitude
    FROM site_profiles WHERE site_id = NEW.id;
    IF (current_ecosystem, current_altitude) IS DISTINCT FROM (NEW.ecosystem_term_id, NEW.altitude_m) THEN
        INSERT INTO site_profiles (site_id, ecosystem_term_id, altitude_m, updated_at)
        VALUES (NEW.id, NEW.ecosystem_term_id, NEW.altitude_m, NEW.updated_at)
        ON CONFLICT (site_id) DO UPDATE SET
            ecosystem_term_id = EXCLUDED.ecosystem_term_id, altitude_m = EXCLUDED.altitude_m,
            updated_by = NULL, updated_actor_type = NULL, updated_at = EXCLUDED.updated_at;
    END IF;
    RETURN NULL;
END
$mirror$;

CREATE TRIGGER sites_mirror_profile
AFTER INSERT OR UPDATE OF ecosystem_term_id, altitude_m ON sites
FOR EACH ROW EXECUTE FUNCTION mirror_legacy_site_profile();

CREATE FUNCTION mirror_site_profile_to_legacy() RETURNS trigger LANGUAGE plpgsql AS $mirror$
BEGIN
    IF TG_OP = 'DELETE' THEN
        UPDATE sites SET ecosystem_term_id = NULL, altitude_m = NULL
        WHERE id = OLD.site_id AND (ecosystem_term_id IS NOT NULL OR altitude_m IS NOT NULL);
    ELSE
        UPDATE sites SET ecosystem_term_id = NEW.ecosystem_term_id, altitude_m = NEW.altitude_m
        WHERE id = NEW.site_id
          AND (ecosystem_term_id, altitude_m) IS DISTINCT FROM (NEW.ecosystem_term_id, NEW.altitude_m);
    END IF;
    RETURN NULL;
END
$mirror$;

CREATE TRIGGER site_profiles_mirror_legacy
AFTER INSERT OR UPDATE OF ecosystem_term_id, altitude_m OR DELETE ON site_profiles
FOR EACH ROW EXECUTE FUNCTION mirror_site_profile_to_legacy();
