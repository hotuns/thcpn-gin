-- name: CreateSite :one
INSERT INTO sites (
    workspace_id,
    project_id,
    name,
    description,
    location_text,
    latitude,
    longitude,
    created_by
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING id, workspace_id, project_id, name, description, location_text, latitude, longitude, status, created_by, created_at, updated_at, ecosystem_term_id, altitude_m;

-- name: GetSite :one
SELECT id, workspace_id, project_id, name, description, location_text, latitude, longitude, status, created_by, created_at, updated_at, ecosystem_term_id, altitude_m
FROM sites
WHERE id = $1;

-- name: GetSiteForUpdate :one
SELECT id, workspace_id, project_id, name, description, location_text, latitude, longitude, status, created_by, created_at, updated_at, ecosystem_term_id, altitude_m
FROM sites
WHERE id = $1 FOR UPDATE;

-- name: ListSitesByWorkspace :many
SELECT id, workspace_id, project_id, name, description, location_text, latitude, longitude, status, created_by, created_at, updated_at, ecosystem_term_id, altitude_m
FROM sites
WHERE workspace_id = $1
ORDER BY created_at DESC, id DESC;

-- name: ListSitesByProject :many
SELECT id, workspace_id, project_id, name, description, location_text, latitude, longitude, status, created_by, created_at, updated_at, ecosystem_term_id, altitude_m
FROM sites
WHERE project_id = $1
ORDER BY created_at DESC, id DESC;

-- name: UpdateSite :one
UPDATE sites
SET name = $2,
    description = $3,
    location_text = $4,
    latitude = $5,
    longitude = $6,
    status = $7,
    updated_at = now()
WHERE id = $1
RETURNING id, workspace_id, project_id, name, description, location_text, latitude, longitude, status, created_by, created_at, updated_at, ecosystem_term_id, altitude_m;

-- name: UpsertSiteProfile :one
INSERT INTO site_profiles (
    site_id,
    ecosystem_term_id,
    altitude_m,
    updated_by,
    updated_actor_type
)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (site_id)
DO UPDATE SET
    ecosystem_term_id = EXCLUDED.ecosystem_term_id,
    altitude_m = EXCLUDED.altitude_m,
    updated_by = COALESCE(EXCLUDED.updated_by, site_profiles.updated_by),
    updated_actor_type = COALESCE(EXCLUDED.updated_actor_type, site_profiles.updated_actor_type),
    updated_at = now()
RETURNING site_id, ecosystem_term_id, altitude_m, updated_by, updated_actor_type, created_at, updated_at;
