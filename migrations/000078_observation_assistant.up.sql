-- Keep sealed credentials out of public policy and general settings history.
CREATE TABLE assistant_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    enabled boolean NOT NULL DEFAULT false,
    endpoint text NOT NULL,
    model text NOT NULL,
    sealed_key bytea NOT NULL,
    monthly_limit integer NOT NULL CHECK (monthly_limit BETWEEN 0 AND 1000000),
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid NOT NULL REFERENCES system_admins(id)
);

-- One reservation per question, not per tool call. No prompts or responses.
CREATE TABLE assistant_usage (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces(id),
    user_id uuid NOT NULL REFERENCES users(id),
    model text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    success boolean NOT NULL DEFAULT false,
    calls integer NOT NULL DEFAULT 0,
    unmetered integer NOT NULL DEFAULT 0,
    input_tokens bigint NOT NULL DEFAULT 0,
    output_tokens bigint NOT NULL DEFAULT 0
);
CREATE INDEX assistant_usage_workspace ON assistant_usage(workspace_id, started_at);
CREATE INDEX assistant_usage_month ON assistant_usage(started_at);
