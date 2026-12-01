-- v64 has no representation for node models or catalog business/source types.
-- Keep those records for the next upgrade. Normal application rollback uses
-- the compatibility columns and needs no database downgrade.
LOCK TABLE sites, devices, lorawan_physical_nodes, product_series, product_models, site_profiles
    IN SHARE ROW EXCLUSIVE MODE;

CREATE SCHEMA ieswatch_0065_rollback;
CREATE TABLE ieswatch_0065_rollback.device_models AS
    SELECT id, product_model_id FROM devices WHERE product_model_id IS NOT NULL;
CREATE TABLE ieswatch_0065_rollback.node_models AS
    SELECT id, product_model_id FROM lorawan_physical_nodes WHERE product_model_id IS NOT NULL;
CREATE TABLE ieswatch_0065_rollback.site_profiles AS TABLE site_profiles;

DROP TRIGGER sites_mirror_profile ON sites;
DROP TRIGGER site_profiles_mirror_legacy ON site_profiles;
DROP FUNCTION mirror_legacy_site_profile();
DROP FUNCTION mirror_site_profile_to_legacy();
DROP TABLE site_profiles;

ALTER TABLE devices DROP COLUMN product_model_id;
ALTER TABLE lorawan_physical_nodes DROP COLUMN product_model_id;
ALTER TABLE product_models SET SCHEMA ieswatch_0065_rollback;
ALTER TABLE product_series SET SCHEMA ieswatch_0065_rollback;
