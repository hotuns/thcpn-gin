-- Operational counters only. They never participate in quota deductions.
CREATE TABLE workspace_image_usage_daily (
    usage_day date NOT NULL,
    workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('thumbnail','preview')),
    loads bigint NOT NULL CHECK (loads > 0),
    measured_bytes bigint NOT NULL CHECK (measured_bytes >= 0),
    estimated_bytes bigint NOT NULL CHECK (estimated_bytes >= 0),
    estimated_loads bigint NOT NULL CHECK (estimated_loads BETWEEN 0 AND loads),
    PRIMARY KEY (usage_day, workspace_id, kind)
);
CREATE INDEX workspace_download_usage_created_idx ON workspace_download_usage(created_at, workspace_id);
