ALTER TABLE device_taxonomy_terms DROP CONSTRAINT device_taxonomy_terms_kind_check,
    ADD CONSTRAINT device_taxonomy_terms_kind_check CHECK (kind IN ('ecosystem', 'product_series', 'product')),
    ADD CONSTRAINT product_series_is_root CHECK (kind <> 'product_series' OR parent_id IS NULL);

-- Existing product IDs and device assignments remain valid until an operator groups them.
