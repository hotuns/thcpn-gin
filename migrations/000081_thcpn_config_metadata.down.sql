DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM thcpn_config_metadata) THEN
        RAISE EXCEPTION 'THCPN platform metadata is in use. Refusing to discard it.';
    END IF;
END $$;
DROP TABLE thcpn_config_metadata;
