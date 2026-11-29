UPDATE device_taxonomy_terms model SET parent_id = NULL
FROM device_taxonomy_terms series WHERE model.parent_id = series.id AND series.kind = 'product_series';
DELETE FROM device_taxonomy_terms WHERE kind = 'product_series';
ALTER TABLE device_taxonomy_terms DROP CONSTRAINT product_series_is_root,
    DROP CONSTRAINT device_taxonomy_terms_kind_check,
    ADD CONSTRAINT device_taxonomy_terms_kind_check CHECK (kind IN ('ecosystem', 'product'));
