package wallboard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/systemsettings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/datasource"
	"thcpn-gin/internal/media"
	"thcpn-gin/internal/telemetry"
)

type Template struct {
	Code                  string          `json:"code"`
	Version               int             `json:"version"`
	ComponentKey          string          `json:"component_key"`
	Name                  string          `json:"name"`
	Description           string          `json:"description"`
	Cover                 string          `json:"cover"`
	Scene                 string          `json:"scene"`
	DefaultRefreshSeconds int             `json:"default_refresh_seconds"`
	ConfigSchema          json.RawMessage `json:"config_schema"`
	SampleData            json.RawMessage `json:"sample_data"`
	Status                string          `json:"status"`
	Tier                  string          `json:"tier"`
	DisplayPrice          string          `json:"display_price"`
	ContactCopy           string          `json:"contact_copy"`
	CanCreate             bool            `json:"can_create"`
}

type Wallboard struct {
	ID              uuid.UUID       `json:"id"`
	WorkspaceID     *uuid.UUID      `json:"workspace_id"`
	Name            string          `json:"name"`
	TemplateCode    string          `json:"template_code"`
	TemplateVersion int             `json:"template_version"`
	TemplateName    string          `json:"template_name"`
	ComponentKey    string          `json:"component_key"`
	Config          json.RawMessage `json:"config"`
	Status          string          `json:"status"`
	CreatedBy       uuid.UUID       `json:"created_by"`
	CreatedAt       time.Time       `json:"created_at"`
	UpdatedAt       time.Time       `json:"updated_at"`
}

type Config struct {
	DeviceID            *uuid.UUID          `json:"device_id,omitempty"`
	SiteID              *uuid.UUID          `json:"site_id,omitempty"`
	SiteIDs             []uuid.UUID         `json:"site_ids,omitempty"`
	DeviceIDs           []uuid.UUID         `json:"device_ids,omitempty"`
	TelemetryStreamIDs  []uuid.UUID         `json:"telemetry_stream_ids,omitempty"`
	ImageStreamIDs      []uuid.UUID         `json:"image_stream_ids,omitempty"`
	ComparisonStreamID  *uuid.UUID          `json:"comparison_stream,omitempty"`
	TrendHours          int                 `json:"trend_hours"`
	Description         string              `json:"description,omitempty"`
	Layout              string              `json:"layout,omitempty"`
	Presentation        string              `json:"presentation,omitempty"`
	DefaultKind         string              `json:"default_kind,omitempty"`
	DefaultInspectorTab string              `json:"default_inspector_tab,omitempty"`
	ShowOverview        *bool               `json:"show_overview,omitempty"`
	ShowImages          *bool               `json:"show_images,omitempty"`
	ShowTrends          *bool               `json:"show_trends,omitempty"`
	ShowLegend          *bool               `json:"show_legend,omitempty"`
	FilmstripExpanded   *bool               `json:"filmstrip_expanded,omitempty"`
	MetricDefaults      map[string][]string `json:"metric_defaults,omitempty"`
}
type Device struct {
	ID               uuid.UUID  `json:"id"`
	Name             string     `json:"name"`
	Status           string     `json:"status"`
	DeviceType       string     `json:"device_type"`
	SiteID           *uuid.UUID `json:"site_id,omitempty"`
	SiteName         string     `json:"site_name,omitempty"`
	Latitude         *float64   `json:"latitude,omitempty"`
	Longitude        *float64   `json:"longitude,omitempty"`
	LocationSource   string     `json:"location_source"`
	Battery          *float64   `json:"battery,omitempty"`
	Signal           *float64   `json:"signal,omitempty"`
	LastReportedAt   *time.Time `json:"last_reported_at,omitempty"`
	RuntimeError     string     `json:"runtime_error,omitempty"`
	DemoSiteLocation bool       `json:"-"`
}
type Site struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	Latitude  *float64  `json:"latitude,omitempty"`
	Longitude *float64  `json:"longitude,omitempty"`
}
type Metric struct {
	DataStreamID uuid.UUID         `json:"data_stream_id"`
	DeviceID     uuid.UUID         `json:"device_id"`
	Name         string            `json:"name"`
	Unit         *string           `json:"unit,omitempty"`
	LatestValue  *float64          `json:"latest_value,omitempty"`
	LatestAt     *time.Time        `json:"latest_at,omitempty"`
	Points       []telemetry.Point `json:"points"`
}
type ImageStream struct {
	DataStreamID uuid.UUID    `json:"data_stream_id"`
	Name         string       `json:"name"`
	Items        []media.Item `json:"items"`
}
type Snapshot struct {
	GeneratedAt time.Time `json:"generated_at"`
	Workspace   struct {
		ID   uuid.UUID `json:"id"`
		Name string    `json:"name"`
	} `json:"workspace"`
	Sites   []Site        `json:"sites"`
	Devices []Device      `json:"devices"`
	Metrics []Metric      `json:"metrics"`
	Images  []ImageStream `json:"images"`
}

type Service struct {
	db         *pgxpool.Pool
	telemetry  *telemetry.Service
	media      *media.Service
	datasource *datasource.Service
}

func NewService(db *pgxpool.Pool, telemetryService *telemetry.Service, mediaService *media.Service, datasourceService *datasource.Service) *Service {
	return &Service{db: db, telemetry: telemetryService, media: mediaService, datasource: datasourceService}
}

func catalog() ([]Template, error) {
	return []Template{{
		Code: "atlas-tech", Version: 1, ComponentKey: "atlas-tech", Name: "一张图 · 科技观测",
		Description: "地图、设备指标与现场影像联动的交互式观测门户", Cover: "atlas", Scene: "organization",
		DefaultRefreshSeconds: 60, ConfigSchema: json.RawMessage(`{"type":"object"}`),
		SampleData: json.RawMessage(`{"devices":[],"metrics":[],"images":[]}`),
	}}, nil
}

func (s *Service) Sync(ctx context.Context) error {
	items, err := catalog()
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "read wallboard templates", err)
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "begin template sync", err)
	}
	defer tx.Rollback(ctx)
	for _, item := range items {
		manifest, _ := json.Marshal(item)
		_, err = tx.Exec(ctx, `INSERT INTO wallboard_templates(code,current_version) VALUES($1,$2) ON CONFLICT(code) DO UPDATE SET current_version=GREATEST(wallboard_templates.current_version,EXCLUDED.current_version),updated_at=now()`, item.Code, item.Version)
		if err != nil {
			return apperr.Wrap(apperr.KindInternal, "sync wallboard template", err)
		}
		_, err = tx.Exec(ctx, `INSERT INTO wallboard_template_versions(template_code,version,manifest_json,config_schema_json,sample_data_json) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, item.Code, item.Version, manifest, item.ConfigSchema, item.SampleData)
		if err != nil {
			return apperr.Wrap(apperr.KindInternal, "sync wallboard template version", err)
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return apperr.Wrap(apperr.KindInternal, "commit template sync", err)
	}
	return nil
}

func (s *Service) Templates(ctx context.Context, admin bool) ([]Template, error) {
	where := "WHERE t.status='published'"
	if admin {
		where = ""
	}
	rows, err := s.db.Query(ctx, `SELECT t.code,t.current_version,t.status,t.tier,t.display_price,t.contact_copy,v.manifest_json,v.config_schema_json,v.sample_data_json FROM wallboard_templates t JOIN wallboard_template_versions v ON v.template_code=t.code AND v.version=t.current_version `+where+` ORDER BY t.code`)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list wallboard templates", err)
	}
	defer rows.Close()
	var items []Template
	for rows.Next() {
		var item Template
		var manifest []byte
		var code, status, tier, displayPrice, contactCopy string
		var version int
		if err = rows.Scan(&code, &version, &status, &tier, &displayPrice, &contactCopy, &manifest, &item.ConfigSchema, &item.SampleData); err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "scan wallboard template", err)
		}
		if err = json.Unmarshal(manifest, &item); err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "decode wallboard template", err)
		}
		applyTemplateSettings(&item, code, version, status, tier, displayPrice, contactCopy)
		item.CanCreate = item.Tier == "free"
		items = append(items, item)
	}
	return items, rows.Err()
}

func applyTemplateSettings(item *Template, code string, version int, status, tier, displayPrice, contactCopy string) {
	item.Code = code
	item.Version = version
	item.Status = status
	item.Tier = tier
	item.DisplayPrice = displayPrice
	item.ContactCopy = contactCopy
}

func (s *Service) Template(ctx context.Context, code string, publishedOnly bool) (Template, error) {
	items, err := s.Templates(ctx, !publishedOnly)
	if err != nil {
		return Template{}, err
	}
	for _, item := range items {
		if item.Code == code {
			return item, nil
		}
	}
	return Template{}, apperr.New(apperr.KindNotFound, "wallboard template not found")
}

// A NULL workspace owns the administrator-only atlas collection.
func boardWorkspace(id uuid.UUID) *uuid.UUID {
	if id == uuid.Nil {
		return nil
	}
	return &id
}

func (s *Service) List(ctx context.Context, workspaceID uuid.UUID) ([]Wallboard, error) {
	rows, err := s.db.Query(ctx, wallboardSelect+` WHERE w.workspace_id IS NOT DISTINCT FROM $1 ORDER BY w.updated_at DESC`, boardWorkspace(workspaceID))
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list wallboards", err)
	}
	defer rows.Close()
	items := make([]Wallboard, 0)
	for rows.Next() {
		item, err := scanWallboard(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}
func (s *Service) Get(ctx context.Context, workspaceID, id uuid.UUID) (Wallboard, error) {
	row := s.db.QueryRow(ctx, wallboardSelect+` WHERE w.workspace_id IS NOT DISTINCT FROM $1 AND w.id=$2`, boardWorkspace(workspaceID), id)
	return scanWallboard(row)
}

const wallboardSelect = `SELECT w.id,w.workspace_id,w.name,w.template_code,w.template_version,(v.manifest_json->>'name'),(v.manifest_json->>'component_key'),w.config_json,w.status,COALESCE(w.created_by,w.created_by_admin),w.created_at,w.updated_at FROM wallboards w JOIN wallboard_template_versions v ON v.template_code=w.template_code AND v.version=w.template_version`

type scanner interface{ Scan(...any) error }

func scanWallboard(row scanner) (Wallboard, error) {
	var item Wallboard
	err := row.Scan(&item.ID, &item.WorkspaceID, &item.Name, &item.TemplateCode, &item.TemplateVersion, &item.TemplateName, &item.ComponentKey, &item.Config, &item.Status, &item.CreatedBy, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Wallboard{}, apperr.New(apperr.KindNotFound, "wallboard not found")
	}
	if err != nil {
		return Wallboard{}, apperr.Wrap(apperr.KindInternal, "read wallboard", err)
	}
	return item, nil
}

func (s *Service) Save(ctx context.Context, workspaceID, actorID, id uuid.UUID, name, templateCode string, raw json.RawMessage) (Wallboard, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Wallboard{}, apperr.New(apperr.KindInvalidArgument, "wallboard name is required")
	}
	if len([]rune(name)) > systemsettings.Int(ctx, "atlas_name", 120) {
		return Wallboard{}, apperr.LimitExceeded("atlas_name", int64(systemsettings.Int(ctx, "atlas_name", 120)), int64(len([]rune(name))), "characters")
	}
	var template Template
	var err error
	if id == uuid.Nil {
		template, err = s.Template(ctx, templateCode, true)
		if err != nil {
			return Wallboard{}, err
		}
		if !template.CanCreate {
			return Wallboard{}, apperr.New(apperr.KindPermissionDenied, "premium wallboard template is preview only")
		}
	} else {
		current, getErr := s.Get(ctx, workspaceID, id)
		if getErr != nil {
			return Wallboard{}, getErr
		}
		template, err = s.templateVersion(ctx, current.TemplateCode, current.TemplateVersion)
		if err != nil {
			return Wallboard{}, err
		}
	}
	config, err := s.validateConfig(ctx, workspaceID, template.Scene, raw)
	if err != nil {
		return Wallboard{}, err
	}
	encoded, _ := json.Marshal(config)
	if id == uuid.Nil {
		id = uuid.New()
		_, err = s.db.Exec(ctx, `INSERT INTO wallboards(id,workspace_id,name,template_code,template_version,config_json,created_by,created_by_admin) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $2::uuid IS NOT NULL THEN $7::uuid END,CASE WHEN $2::uuid IS NULL THEN $7::uuid END)`, id, boardWorkspace(workspaceID), name, template.Code, template.Version, encoded, actorID)
	} else {
		result, e := s.db.Exec(ctx, `UPDATE wallboards SET name=$3,config_json=$4,updated_at=now() WHERE workspace_id IS NOT DISTINCT FROM $1 AND id=$2 AND status='active'`, boardWorkspace(workspaceID), id, name, encoded)
		err = e
		if err == nil && result.RowsAffected() == 0 {
			return Wallboard{}, apperr.New(apperr.KindNotFound, "wallboard not found")
		}
	}
	if err != nil {
		return Wallboard{}, apperr.Wrap(apperr.KindInternal, "save wallboard", err)
	}
	return s.Get(ctx, workspaceID, id)
}
func (s *Service) Archive(ctx context.Context, workspaceID, id uuid.UUID) error {
	result, err := s.db.Exec(ctx, `UPDATE wallboards SET status='archived',updated_at=now() WHERE workspace_id IS NOT DISTINCT FROM $1 AND id=$2`, boardWorkspace(workspaceID), id)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "archive wallboard", err)
	}
	if result.RowsAffected() == 0 {
		return apperr.New(apperr.KindNotFound, "wallboard not found")
	}
	return nil
}

func (s *Service) validateConfig(ctx context.Context, workspaceID uuid.UUID, scene string, raw json.RawMessage) (Config, error) {
	var c Config
	if len(raw) == 0 || json.Unmarshal(raw, &c) != nil {
		return c, apperr.New(apperr.KindInvalidArgument, "invalid wallboard config")
	}
	if c.TrendHours <= 0 {
		c.TrendHours = 24
	}
	if c.TrendHours > systemsettings.Int(ctx, "atlas_trend_hours", 720) {
		return c, apperr.LimitExceeded("atlas_trend_hours", int64(systemsettings.Int(ctx, "atlas_trend_hours", 720)), int64(c.TrendHours), "hours")
	}
	if c.Layout != "" && c.Layout != "balanced" && c.Layout != "map" {
		return c, apperr.New(apperr.KindInvalidArgument, "layout must be balanced or map")
	}
	if c.Presentation == "" {
		c.Presentation = "technology"
	}
	switch c.Presentation {
	case "technology", "panorama", "deep-blue", "plot-monitor", "network-ops", "visual-patrol":
	default:
		return c, apperr.New(apperr.KindInvalidArgument, "unknown atlas presentation")
	}
	if c.DefaultKind != "" {
		switch c.DefaultKind {
		case "all", "standalone", "network", "carbon_sink", "camera":
		default:
			return c, apperr.New(apperr.KindInvalidArgument, "invalid default_kind")
		}
	}
	if c.DefaultInspectorTab != "" && c.DefaultInspectorTab != "readings" && c.DefaultInspectorTab != "trends" {
		return c, apperr.New(apperr.KindInvalidArgument, "invalid default_inspector_tab")
	}
	for kind, codes := range c.MetricDefaults {
		if !strings.HasPrefix(kind, "device:") || len(kind) <= len("device:") || len(codes) > 6 {
			return c, apperr.New(apperr.KindInvalidArgument, "metric defaults require a device type and at most six metric codes")
		}
		seen := make(map[string]bool)
		for _, code := range codes {
			if strings.TrimSpace(code) == "" || seen[code] {
				return c, apperr.New(apperr.KindInvalidArgument, "metric default codes must be non-empty and unique")
			}
			seen[code] = true
		}
	}
	if len([]rune(c.Description)) > systemsettings.Int(ctx, "atlas_description", 300) {
		return c, apperr.LimitExceeded("atlas_description", int64(systemsettings.Int(ctx, "atlas_description", 300)), int64(len([]rune(c.Description))), "characters")
	}
	if scene == "site" && c.SiteID == nil {
		return c, apperr.New(apperr.KindInvalidArgument, "site_id is required")
	}
	if scene == "device" && c.DeviceID == nil {
		return c, apperr.New(apperr.KindInvalidArgument, "device_id is required")
	}
	if scene == "organization" && len(c.DeviceIDs) > systemsettings.Int(ctx, "atlas_devices", 50) {
		return c, apperr.LimitExceeded("atlas_devices", int64(systemsettings.Int(ctx, "atlas_devices", 50)), int64(len(c.DeviceIDs)), "devices")
	}
	if len(c.SiteIDs) > 50 {
		return c, apperr.New(apperr.KindInvalidArgument, "site_ids cannot exceed 50")
	}
	siteIDs := append([]uuid.UUID{}, c.SiteIDs...)
	if c.SiteID != nil {
		siteIDs = append(siteIDs, *c.SiteID)
	}
	for _, siteID := range siteIDs {
		if workspaceID == uuid.Nil {
			if err := s.requireRow(ctx, `SELECT 1 FROM sites WHERE id=$1 AND status='active'`, siteID); err != nil {
				return c, err
			}
			continue
		}
		if err := s.requireRow(ctx, `SELECT 1 FROM sites WHERE id=$1 AND workspace_id=$2 AND status='active'`, siteID, workspaceID); err != nil {
			return c, err
		}
	}
	ids := append([]uuid.UUID{}, c.DeviceIDs...)
	if c.DeviceID != nil {
		ids = append(ids, *c.DeviceID)
	}
	for _, id := range ids {
		if workspaceID == uuid.Nil {
			if err := s.requireRow(ctx, `SELECT 1 FROM devices WHERE id=$1`, id); err != nil {
				return c, err
			}
			continue
		}
		if err := s.requireRow(ctx, `SELECT 1 FROM devices d WHERE d.id=$1 AND (EXISTS (SELECT 1 FROM device_assignments da WHERE da.device_id=d.id AND da.workspace_id=$2 AND da.status='active') OR EXISTS (SELECT 1 FROM demo_showcase_devices dsd JOIN workspaces w ON w.owner_user_id=dsd.user_id AND w.is_demo_workspace=true AND w.status='active' WHERE w.id=$2 AND (dsd.device_id=d.id OR EXISTS (SELECT 1 FROM device_relations dr WHERE dr.parent_device_id=dsd.device_id AND dr.child_device_id=d.id AND dr.relation_type='gateway_node' AND dr.status='active'))))`, id, workspaceID); err != nil {
			return c, err
		}
	}
	streamIDs := append(append([]uuid.UUID{}, c.TelemetryStreamIDs...), c.ImageStreamIDs...)
	if c.ComparisonStreamID != nil {
		streamIDs = append(streamIDs, *c.ComparisonStreamID)
	}
	for _, id := range streamIDs {
		if workspaceID == uuid.Nil {
			if err := s.requireRow(ctx, `SELECT 1 FROM data_streams WHERE id=$1 AND status='active'`, id); err != nil {
				return c, err
			}
			continue
		}
		if err := s.requireRow(ctx, `SELECT 1 FROM data_streams ds WHERE ds.id=$1 AND ds.status='active' AND (EXISTS (SELECT 1 FROM device_assignments da WHERE da.device_id=ds.device_id AND da.workspace_id=$2 AND da.status='active') OR EXISTS (SELECT 1 FROM demo_showcase_devices dsd JOIN workspaces w ON w.owner_user_id=dsd.user_id AND w.is_demo_workspace=true AND w.status='active' WHERE w.id=$2 AND (dsd.device_id=ds.device_id OR EXISTS (SELECT 1 FROM device_relations dr WHERE dr.parent_device_id=dsd.device_id AND dr.child_device_id=ds.device_id AND dr.relation_type='gateway_node' AND dr.status='active'))))`, id, workspaceID); err != nil {
			return c, err
		}
	}
	return c, nil
}
func (s *Service) requireRow(ctx context.Context, q string, args ...any) error {
	var one int
	err := s.db.QueryRow(ctx, q, args...).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.New(apperr.KindInvalidArgument, "wallboard resource is unavailable in this scope")
	}
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "validate wallboard resource", err)
	}
	return nil
}

func (s *Service) Snapshot(ctx context.Context, workspaceID, id uuid.UUID) (Snapshot, error) {
	item, err := s.Get(ctx, workspaceID, id)
	if err != nil {
		return Snapshot{}, err
	}
	var cfg Config
	if json.Unmarshal(item.Config, &cfg) != nil {
		return Snapshot{}, apperr.New(apperr.KindInternal, "invalid saved wallboard config")
	}
	template, err := s.templateVersion(ctx, item.TemplateCode, item.TemplateVersion)
	if err != nil {
		return Snapshot{}, err
	}
	if _, err = s.validateConfig(ctx, workspaceID, template.Scene, item.Config); err != nil {
		return Snapshot{}, err
	}
	return s.buildSnapshot(ctx, workspaceID, cfg)
}
func (s *Service) templateVersion(ctx context.Context, code string, version int) (Template, error) {
	var manifest []byte
	var t Template
	err := s.db.QueryRow(ctx, `SELECT manifest_json FROM wallboard_template_versions WHERE template_code=$1 AND version=$2`, code, version).Scan(&manifest)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, apperr.New(apperr.KindNotFound, "wallboard template version not found")
	}
	if err != nil {
		return t, apperr.Wrap(apperr.KindInternal, "read wallboard template version", err)
	}
	if json.Unmarshal(manifest, &t) != nil {
		return t, apperr.New(apperr.KindInternal, "invalid wallboard template version")
	}
	return t, nil
}

func (s *Service) buildSnapshot(ctx context.Context, workspaceID uuid.UUID, cfg Config) (Snapshot, error) {
	out := Snapshot{
		Sites:   make([]Site, 0),
		Devices: make([]Device, 0),
		Metrics: make([]Metric, 0),
		Images:  make([]ImageStream, 0),
	}
	out.GeneratedAt = time.Now().UTC()
	if err := s.db.QueryRow(ctx, `SELECT id,name FROM workspaces WHERE id=$1 AND status='active'`, workspaceID).Scan(&out.Workspace.ID, &out.Workspace.Name); err != nil {
		return out, apperr.Wrap(apperr.KindInternal, "read wallboard workspace", err)
	}
	siteRows, err := s.db.Query(ctx, `SELECT id,name,latitude,longitude FROM sites WHERE workspace_id=$1 AND status='active' ORDER BY name`, workspaceID)
	if err != nil {
		return out, err
	}
	for siteRows.Next() {
		var v Site
		if err = siteRows.Scan(&v.ID, &v.Name, &v.Latitude, &v.Longitude); err != nil {
			siteRows.Close()
			return out, err
		}
		out.Sites = append(out.Sites, v)
	}
	siteRows.Close()
	deviceSQL := `SELECT d.id,COALESCE(dsd.demo_name,d.name),d.status,d.device_type,COALESCE(dsd.site_id,da.site_id),COALESCE(s.name,''),s.latitude,s.longitude,(dsd.site_id IS NOT NULL AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL) FROM devices d LEFT JOIN device_assignments da ON da.device_id=d.id AND da.workspace_id=$1 AND da.status='active' LEFT JOIN LATERAL (SELECT ref.device_id,ref.site_id,CASE WHEN ref.device_id=d.id THEN ref.demo_name END AS demo_name FROM demo_showcase_devices ref JOIN users u ON u.id=ref.user_id AND u.is_demo=true AND u.status='active' WHERE ref.workspace_id=$1 AND (ref.device_id=d.id OR EXISTS (SELECT 1 FROM device_relations dr WHERE dr.parent_device_id=ref.device_id AND dr.child_device_id=d.id AND dr.relation_type='gateway_node' AND dr.status='active')) ORDER BY (ref.device_id=d.id) DESC LIMIT 1) dsd ON true LEFT JOIN sites s ON s.id=COALESCE(dsd.site_id,da.site_id) WHERE (da.workspace_id=$1 OR dsd.device_id IS NOT NULL)`
	args := []any{workspaceID}
	if cfg.SiteID != nil {
		deviceSQL += ` AND COALESCE(dsd.site_id,da.site_id)=$2`
		args = append(args, *cfg.SiteID)
	} else if len(cfg.SiteIDs) > 0 {
		deviceSQL += ` AND COALESCE(dsd.site_id,da.site_id)=ANY($2)`
		args = append(args, cfg.SiteIDs)
	} else if cfg.DeviceID != nil {
		deviceSQL += ` AND d.id=$2`
		args = append(args, *cfg.DeviceID)
	} else if len(cfg.DeviceIDs) > 0 {
		deviceSQL += ` AND d.id=ANY($2)`
		args = append(args, cfg.DeviceIDs)
	}
	deviceSQL += ` ORDER BY d.name`
	rows, err := s.db.Query(ctx, deviceSQL, args...)
	if err != nil {
		return out, apperr.Wrap(apperr.KindInternal, "list wallboard devices", err)
	}
	for rows.Next() {
		var v Device
		if err = rows.Scan(&v.ID, &v.Name, &v.Status, &v.DeviceType, &v.SiteID, &v.SiteName, &v.Latitude, &v.Longitude, &v.DemoSiteLocation); err != nil {
			rows.Close()
			return out, err
		}
		out.Devices = append(out.Devices, v)
	}
	rows.Close()
	if s.datasource != nil && len(out.Devices) > 0 {
		deviceIDs := make([]uuid.UUID, 0, len(out.Devices))
		for _, device := range out.Devices {
			deviceIDs = append(deviceIDs, device.ID)
		}
		runtime, runtimeErr := s.datasource.DeviceRuntime(ctx, deviceIDs)
		if runtimeErr == nil {
			applyRuntime(&out, runtime)
		} else {
			for i := range out.Devices {
				out.Devices[i].RuntimeError = apperr.MessageOf(runtimeErr)
			}
		}
	}
	start := out.GeneratedAt.Add(-time.Duration(cfg.TrendHours) * time.Hour)
	metricStreamIDs := cfg.TelemetryStreamIDs
	if cfg.ComparisonStreamID != nil {
		deviceIDs := make([]uuid.UUID, 0, len(out.Devices))
		for _, device := range out.Devices {
			deviceIDs = append(deviceIDs, device.ID)
		}
		rows, queryErr := s.db.Query(ctx, `SELECT matched.id FROM data_streams selected JOIN data_streams matched ON matched.code=selected.code AND matched.type='telemetry' AND matched.status='active' WHERE selected.id=$1 AND matched.device_id=ANY($2::uuid[]) ORDER BY matched.device_id`, *cfg.ComparisonStreamID, deviceIDs)
		if queryErr != nil {
			return out, apperr.Wrap(apperr.KindInternal, "resolve comparison streams", queryErr)
		}
		metricStreamIDs = make([]uuid.UUID, 0, len(deviceIDs))
		for rows.Next() {
			var streamID uuid.UUID
			if err = rows.Scan(&streamID); err != nil {
				rows.Close()
				return out, err
			}
			metricStreamIDs = append(metricStreamIDs, streamID)
		}
		rows.Close()
	}
	for _, streamID := range metricStreamIDs {
		result, e := s.telemetry.QueryInternal(ctx, telemetry.QueryInput{DataStreamID: &streamID, StartTime: start, EndTime: out.GeneratedAt, Limit: 500})
		if e != nil {
			return out, e
		}
		for _, series := range result.Series {
			metric := Metric{DataStreamID: series.DataStreamID, Name: series.Name, Unit: series.Unit, Points: series.Points}
			_ = s.db.QueryRow(ctx, `SELECT device_id FROM data_streams WHERE id=$1`, series.DataStreamID).Scan(&metric.DeviceID)
			if len(series.Points) > 0 {
				last := series.Points[len(series.Points)-1]
				metric.LatestValue = &last.Value
				metric.LatestAt = &last.Timestamp
			}
			out.Metrics = append(out.Metrics, metric)
		}
	}
	imageStart := out.GeneratedAt.AddDate(0, 0, -7)
	for _, streamID := range cfg.ImageStreamIDs {
		var name string
		if err = s.db.QueryRow(ctx, `SELECT name FROM data_streams WHERE id=$1`, streamID).Scan(&name); err != nil {
			return out, apperr.Wrap(apperr.KindInternal, "read image stream", err)
		}
		result, e := s.media.List(ctx, media.QueryInput{DataStreamID: &streamID, MediaType: "image", StartTime: imageStart, EndTime: out.GeneratedAt, Page: 1, PageSize: 20, AllowUnassigned: true})
		if e != nil {
			return out, e
		}
		out.Images = append(out.Images, ImageStream{DataStreamID: streamID, Name: name, Items: result.Items})
	}
	return out, nil
}

func applyRuntime(snapshot *Snapshot, runtime platform.DeviceRuntimeBatch) {
	items := make(map[uuid.UUID]platform.DeviceRuntimeItem, len(runtime.Items))
	failures := make(map[uuid.UUID]string, len(runtime.Failures))
	for _, item := range runtime.Items {
		items[item.DeviceID] = item
	}
	for _, failure := range runtime.Failures {
		failures[failure.DeviceID] = failure.Error
	}
	for i := range snapshot.Devices {
		device := &snapshot.Devices[i]
		device.LocationSource = "site"
		if item, ok := items[device.ID]; ok {
			if item.SourceDevice.Status != nil && strings.TrimSpace(*item.SourceDevice.Status) != "" {
				device.Status = strings.ToLower(strings.TrimSpace(*item.SourceDevice.Status))
			}
			if !device.DemoSiteLocation && item.SourceDevice.Latitude != nil && item.SourceDevice.Longitude != nil {
				device.Latitude, device.Longitude = item.SourceDevice.Latitude, item.SourceDevice.Longitude
				device.LocationSource = "device"
			}
			device.Battery = numericAttribute(item.Attributes["battery"])
			device.Signal = numericAttribute(item.Attributes["signal"])
			device.LastReportedAt = latestRuntimeTime(item)
		}
		device.RuntimeError = failures[device.ID]
		if device.Latitude == nil || device.Longitude == nil {
			device.LocationSource = "unconfigured"
		}
	}
}

func numericAttribute(value platform.RuntimeAttribute) *float64 {
	if value.RawValue == "" {
		return nil
	}
	number, err := strconv.ParseFloat(strings.TrimSpace(value.RawValue), 64)
	if err != nil {
		return nil
	}
	return &number
}

func latestRuntimeTime(item platform.DeviceRuntimeItem) *time.Time {
	var latest *time.Time
	for _, value := range item.Attributes {
		candidate := value.SampledAt
		if latest == nil || candidate.After(*latest) {
			latest = &candidate
		}
	}
	if item.SourceDevice.UpdatedAt != nil && (latest == nil || item.SourceDevice.UpdatedAt.After(*latest)) {
		latest = item.SourceDevice.UpdatedAt
	}
	return latest
}

func PreviewSnapshot(template Template) (any, error) {
	var value any
	if err := json.Unmarshal(template.SampleData, &value); err != nil {
		return nil, fmt.Errorf("decode sample data: %w", err)
	}
	return value, nil
}
