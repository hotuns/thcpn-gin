-- Live scans and bounded historical sweeps must advance independently.
CREATE TABLE processing_scan_progress (
    task_id uuid NOT NULL,
    task_version integer NOT NULL,
    historical boolean NOT NULL,
    resume_from timestamptz,
    next_scan_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (task_id, task_version, historical),
    FOREIGN KEY (task_id, task_version) REFERENCES processing_task_versions(task_id, version) ON DELETE CASCADE
);
