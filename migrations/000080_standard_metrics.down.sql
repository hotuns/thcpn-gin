-- Keep both dictionaries and user decisions recoverable after real use.
DO $$
BEGIN
 IF EXISTS(SELECT FROM stream_observations)
    OR EXISTS(SELECT FROM standard_metrics WHERE revision>1)
    OR (SELECT count(*) FROM standard_metrics)<>19
    OR EXISTS(SELECT FROM sensor_templates WHERE jsonb_path_exists(metrics,'$[*].standard_code'))
    OR EXISTS(SELECT FROM lorawan_v2_node_config_snapshots WHERE jsonb_path_exists(metrics_json,'$[*].standard_code'))
 THEN RAISE EXCEPTION 'Observation metadata is in use. Archive and detach it before rollback.'; END IF;
END $$;
DROP TABLE stream_observations;
DROP TABLE standard_metrics;
