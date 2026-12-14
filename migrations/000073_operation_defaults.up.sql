-- Missing rows mean inheritance. Explicit false must survive a source sync.
CREATE TABLE product_operation_defaults (
    model_id uuid NOT NULL REFERENCES product_models(id) ON DELETE CASCADE,
    capability_code text NOT NULL REFERENCES device_capability_definitions(code)
        CHECK (capability_code IN ('firmware_update','calibratable')),
    enabled boolean NOT NULL,
    PRIMARY KEY(model_id, capability_code)
);
CREATE TABLE device_operation_overrides (
    device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    capability_code text NOT NULL REFERENCES device_capability_definitions(code)
        CHECK (capability_code IN ('firmware_update','calibratable')),
    enabled boolean NOT NULL,
    PRIMARY KEY(device_id, capability_code)
);
-- Calibration was a manual grant. Firmware was auto-added on every source
-- sync, so only its absence on a registered source signals an exception.
INSERT INTO device_operation_overrides(device_id, capability_code, enabled)
SELECT device_id,capability_code,true FROM device_capabilities WHERE capability_code='calibratable'
UNION
SELECT r.device_id,'firmware_update',false FROM device_source_refs r
JOIN data_sources s ON s.id=r.data_source_id
WHERE r.status='active' AND s.source_family IN ('thcpn','lorawan_v2','carbon')
AND NOT EXISTS (SELECT 1 FROM device_capabilities c WHERE c.device_id=r.device_id AND c.capability_code='firmware_update');

-- All manual calibration grants now live in overrides. Inheriting again
-- must remove that grant when no model provides it.
DELETE FROM device_capabilities WHERE capability_code='calibratable';

CREATE VIEW effective_device_capabilities AS
SELECT candidate.device_id,candidate.capability_code FROM (
    SELECT o.device_id,o.capability_code FROM device_operation_overrides o WHERE o.enabled
    UNION ALL
    SELECT d.id,m.capability_code FROM devices d
    JOIN product_operation_defaults m ON m.model_id=d.product_model_id AND m.enabled
    WHERE NOT EXISTS (SELECT 1 FROM device_operation_overrides o WHERE o.device_id=d.id AND o.capability_code=m.capability_code)
    UNION ALL
    SELECT c.device_id,c.capability_code FROM device_capabilities c
    JOIN devices d ON d.id=c.device_id
    WHERE NOT EXISTS (SELECT 1 FROM device_operation_overrides o WHERE o.device_id=c.device_id AND o.capability_code=c.capability_code)
      AND NOT EXISTS (SELECT 1 FROM product_operation_defaults m WHERE m.model_id=d.product_model_id AND m.capability_code=c.capability_code)
) candidate JOIN device_capability_definitions def ON def.code=candidate.capability_code AND def.status='active';
