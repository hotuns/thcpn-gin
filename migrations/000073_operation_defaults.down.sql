-- Materialize configured decisions so rollback preserves the effective values.
DELETE FROM device_capabilities c USING devices d
WHERE c.device_id=d.id AND c.capability_code IN ('firmware_update','calibratable')
AND COALESCE((SELECT enabled FROM device_operation_overrides WHERE device_id=d.id AND capability_code=c.capability_code),
             (SELECT enabled FROM product_operation_defaults WHERE model_id=d.product_model_id AND capability_code=c.capability_code)) IS FALSE;
INSERT INTO device_capabilities(device_id,capability_code)
SELECT d.id,def.code FROM devices d CROSS JOIN device_capability_definitions def
WHERE def.code IN ('firmware_update','calibratable')
AND COALESCE((SELECT enabled FROM device_operation_overrides WHERE device_id=d.id AND capability_code=def.code),
             (SELECT enabled FROM product_operation_defaults WHERE model_id=d.product_model_id AND capability_code=def.code)) IS TRUE
ON CONFLICT(device_id,capability_code) DO NOTHING;
DROP VIEW effective_device_capabilities;
DROP TABLE device_operation_overrides;
DROP TABLE product_operation_defaults;
