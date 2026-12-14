DROP VIEW device_image_sources;
DROP TABLE image_stream_settings;
DROP TABLE product_image_defaults;
ALTER TABLE processing_task_versions DROP COLUMN legacy_inputs;
ALTER TABLE processing_tasks DROP COLUMN input_issue;
