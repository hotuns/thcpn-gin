package device

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/deviceclassification"
	"thcpn-gin/internal/imagery"
	"thcpn-gin/internal/nodeprofile"
)

type Service struct {
	db      *pgxpool.Pool
	queries *sqlc.Queries
}

type Device struct {
	OperationOverrides  map[string]bool  `json:"operation_overrides,omitempty"`
	Capture             []string         `json:"capture_features"`
	Operations          []string         `json:"operation_features"`
	ProcessingOptions   []imagery.Option `json:"processing_options"`
	AssetNo             string           `json:"asset_no,omitempty"`
	HardwareSN          *string          `json:"hardware_sn,omitempty"`
	Tags                []string         `json:"tags,omitempty"`
	ICCID               *string          `json:"iccid,omitempty"`
	SourceFamily        string           `json:"source_family,omitempty"`
	SourceStatus        string           `json:"source_status,omitempty"`
	Features            []string         `json:"features"`
	ID                  uuid.UUID        `json:"id"`
	AssignmentID        *uuid.UUID       `json:"assignment_id,omitempty"`
	WorkspaceID         *uuid.UUID       `json:"workspace_id,omitempty"`
	SourceWorkspaceName string           `json:"source_workspace_name,omitempty"`
	SourceProjectName   string           `json:"source_project_name,omitempty"`
	SourceSiteName      string           `json:"source_site_name,omitempty"`
	ProjectID           *uuid.UUID       `json:"project_id,omitempty"`
	SiteID              *uuid.UUID       `json:"site_id,omitempty"`
	ProductID           *string          `json:"product_id,omitempty"`
	ProductModelID      *uuid.UUID       `json:"product_model_id,omitempty"`
	ProductSeriesID     *uuid.UUID       `json:"product_series_id,omitempty"`
	ProductSeriesName   string           `json:"product_series_name,omitempty"`
	ProductName         string           `json:"product_name,omitempty"`
	BusinessType        string           `json:"business_type,omitempty"`
	SerialNo            string           `json:"serial_no"`
	Name                string           `json:"name"`
	Status              string           `json:"status"`
	ActivatedAt         *time.Time       `json:"activated_at,omitempty"`
	LifecycleStatus     string           `json:"lifecycle_status"`
	LifecycleUpdatedAt  *time.Time       `json:"lifecycle_updated_at,omitempty"`
	DeviceType          string           `json:"device_type"`
	AssignedBy          *uuid.UUID       `json:"assigned_by,omitempty"`
	AssignedAt          *time.Time       `json:"assigned_at,omitempty"`
	WorkspaceName       *string          `json:"workspace_name,omitempty"`
	ProjectName         *string          `json:"project_name,omitempty"`
	SiteName            *string          `json:"site_name,omitempty"`
	AssignedByName      string           `json:"assigned_by_name,omitempty"`
	ExternalKey         string           `json:"external_key,omitempty"`
	ExternalDeviceID    *int64           `json:"external_device_id,omitempty"`
	Capabilities        []string         `json:"capabilities"`
	TopologyRole        string           `json:"topology_role"`
	ChildCount          int64            `json:"child_count"`
	CreatedAt           time.Time        `json:"created_at"`
	UpdatedAt           time.Time        `json:"updated_at"`
}

type DeviceOperation struct {
	ID            uuid.UUID       `json:"id"`
	WorkspaceID   uuid.UUID       `json:"workspace_id"`
	DeviceID      uuid.UUID       `json:"device_id"`
	OperationType string          `json:"operation_type"`
	Status        string          `json:"status"`
	Request       json.RawMessage `json:"request"`
	RequestedBy   uuid.UUID       `json:"requested_by"`
	CreatedAt     time.Time       `json:"created_at"`
	UpdatedAt     time.Time       `json:"updated_at"`
}

type DeviceLifecycleEvent struct {
	ID          uuid.UUID  `json:"id"`
	DeviceID    uuid.UUID  `json:"device_id"`
	FromStatus  *string    `json:"from_status,omitempty"`
	ToStatus    string     `json:"to_status"`
	OccurredAt  time.Time  `json:"occurred_at"`
	Note        *string    `json:"note,omitempty"`
	ActorUserID *uuid.UUID `json:"actor_user_id,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`
}

type DeviceLifecycle struct {
	Device Device                 `json:"device"`
	Events []DeviceLifecycleEvent `json:"events"`
}

type DeviceCapabilityDefinition struct {
	Code      string    `json:"code"`
	Name      string    `json:"name"`
	Status    string    `json:"status"`
	SortOrder int32     `json:"sort_order"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type SystemRoleDefinition struct {
	ID        uuid.UUID `json:"id"`
	Code      string    `json:"code"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type DeviceRelation struct {
	ID                     uuid.UUID `json:"id"`
	ParentDeviceID         uuid.UUID `json:"parent_device_id"`
	ChildDeviceID          uuid.UUID `json:"child_device_id"`
	RelationType           string    `json:"relation_type"`
	DataSourceID           uuid.UUID `json:"data_source_id"`
	ExternalParentDeviceID int64     `json:"external_parent_device_id"`
	ExternalChildDeviceID  int64     `json:"external_child_device_id"`
	Status                 string    `json:"status"`
	SyncedAt               time.Time `json:"synced_at"`
	CreatedAt              time.Time `json:"created_at"`
	UpdatedAt              time.Time `json:"updated_at"`
}

type DeviceChild struct {
	Relation DeviceRelation `json:"relation"`
	Device   Device         `json:"device"`
}

type CreateInput struct {
	WorkspaceID  uuid.UUID
	ProjectID    *uuid.UUID
	SiteID       *uuid.UUID
	ProductID    string
	Name         string
	Capabilities []string
	ActorUserID  uuid.UUID
}

type ListInput struct {
	WorkspaceID uuid.UUID
	ProjectID   *uuid.UUID
	SiteID      *uuid.UUID
}

type UpdateInput struct {
	DeviceID     uuid.UUID
	ProjectID    *uuid.UUID
	SiteID       *uuid.UUID
	ProductID    *string
	Name         *string
	Status       *string
	Capabilities *[]string
}

type DemoPlacementInput struct {
	UserID       uuid.UUID
	DeviceID     uuid.UUID
	ProjectID    *uuid.UUID
	SiteID       *uuid.UUID
	ProjectIDSet bool
	SiteIDSet    bool
}

type AdminUpdateInput struct {
	StatusReason      string
	Actor             uuid.UUID
	HardwareSN        *string
	ICCID             *string
	DeviceID          uuid.UUID
	ProductID         *string
	ProductModelID    *uuid.UUID
	ProductModelIDSet bool
	Name              *string
	Status            *string
	DeviceType        *string
	Capabilities      *[]string
}

type CreateCapabilityDefinitionInput struct {
	Code      string
	Name      string
	Status    string
	SortOrder int32
}

type UpdateCapabilityDefinitionInput struct {
	Code      string
	Name      string
	Status    string
	SortOrder int32
}

type UpdateSystemRoleInput struct {
	Code string
	Name string
}

type CalibrationInput struct {
	DeviceID        uuid.UUID
	CalibrationType string
	Parameters      json.RawMessage
	ActorUserID     uuid.UUID
}

type FirmwareUpgradeInput struct {
	DeviceID        uuid.UUID
	FirmwareVersion string
	PackageURI      string
	Checksum        string
	ScheduledAt     *time.Time
	ActorUserID     uuid.UUID
}

type TransferInput struct {
	DeviceID                   uuid.UUID
	TargetWorkspaceID          uuid.UUID
	ProjectID                  *uuid.UUID
	SiteID                     *uuid.UUID
	TransferHistoricalDatasets bool
	ConfirmDatasetPolicy       bool
	ActorUserID                uuid.UUID
}

type AssignInput struct {
	DeviceID          uuid.UUID
	TargetWorkspaceID uuid.UUID
	ProjectID         *uuid.UUID
	SiteID            *uuid.UUID
	ActorUserID       uuid.UUID
}

type AddChildInput struct {
	ParentDeviceID uuid.UUID
	ChildDeviceID  uuid.UUID
	ActorUserID    uuid.UUID
}

type RemoveChildInput struct {
	ParentDeviceID uuid.UUID
	ChildDeviceID  uuid.UUID
	ActorUserID    uuid.UUID
}

type UnbindInput struct {
	DeviceID    uuid.UUID
	ActorUserID uuid.UUID
}

type UpdateLifecycleInput struct {
	ReturnToStock   bool
	Administrator   bool
	DeviceID        uuid.UUID
	LifecycleStatus string
	OccurredAt      *time.Time
	Note            string
	ActorUserID     uuid.UUID
}

type UpdateCapabilitiesInput struct {
	OperationOverrides map[string]bool
	AppendOnly         bool
	DeviceID           uuid.UUID
	Capabilities       []string
	ActorUserID        uuid.UUID
}

func NewService(db *pgxpool.Pool) *Service {
	return &Service{
		db:      db,
		queries: sqlc.New(db),
	}
}

func (s *Service) Create(ctx context.Context, input CreateInput) (Device, error) {
	name := strings.TrimSpace(input.Name)
	if input.WorkspaceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "workspace id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	if input.SiteID != nil && input.ProjectID == nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "project_id is required when site_id is set")
	}
	if name == "" {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device name is required")
	}
	capabilities, err := normalizeCapabilities(input.Capabilities)
	if err != nil {
		return Device{}, err
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "begin create device transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()

	q := s.queries.WithTx(tx)
	if err := validateCapabilityCodes(ctx, q, capabilities); err != nil {
		return Device{}, err
	}
	created, err := q.CreateDevice(ctx, sqlc.CreateDeviceParams{
		ProductID: nullableTrimmedString(input.ProductID),
		Name:      name,
	})
	if err != nil {
		return Device{}, mapWriteError(err, "create device")
	}
	assignment, err := q.CreateDeviceAssignment(ctx, sqlc.CreateDeviceAssignmentParams{
		DeviceID:       created.ID,
		WorkspaceID:    input.WorkspaceID,
		ProjectID:      input.ProjectID,
		SiteID:         input.SiteID,
		AssignedBy:     &input.ActorUserID,
		AssignedByType: "user",
	})
	if err != nil {
		return Device{}, mapWriteError(err, "assign device")
	}

	if err := saveOperations(ctx, tx, created.ID, capabilities, nil, true); err != nil {
		return Device{}, err
	}
	if err := replaceCapabilities(ctx, q, created.ID, capabilities); err != nil {
		return Device{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "commit create device transaction", err)
	}
	committed = true

	return s.withInteraction(ctx, fromSQLWithAssignment(created, assignment, capabilities))
}

func (s *Service) Get(ctx context.Context, deviceID uuid.UUID) (Device, error) {
	if deviceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}

	row, err := s.queries.GetDeviceWithActiveAssignment(ctx, deviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	capabilities, err := s.queries.ListDeviceCapabilities(ctx, deviceID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}

	return s.withInteraction(ctx, fromAssignedSQL(row, capabilities))
}

func (s *Service) GetAsset(ctx context.Context, deviceID uuid.UUID) (Device, error) {
	row, err := s.queries.GetDevice(ctx, deviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	capabilities, err := s.queries.ListDeviceCapabilities(ctx, deviceID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	return s.withInteraction(ctx, fromSQL(row, capabilities))
}

func (s *Service) List(ctx context.Context, input ListInput) ([]Device, error) {
	if input.WorkspaceID == uuid.Nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "workspace id is required")
	}
	if input.SiteID != nil && input.ProjectID == nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "project_id is required when site_id is set")
	}

	var err error
	items := make([]Device, 0)
	switch {
	case input.SiteID != nil:
		rows, err := s.queries.ListDevicesBySite(ctx, sqlc.ListDevicesBySiteParams{
			WorkspaceID: input.WorkspaceID,
			SiteID:      input.SiteID,
		})
		if err == nil {
			for _, row := range rows {
				capabilities, err := s.queries.ListDeviceCapabilities(ctx, row.ID)
				if err != nil {
					return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
				}
				items = append(items, fromSiteRow(row, capabilities))
			}
		}
	case input.ProjectID != nil:
		rows, err := s.queries.ListDevicesByProject(ctx, sqlc.ListDevicesByProjectParams{
			WorkspaceID: input.WorkspaceID,
			ProjectID:   input.ProjectID,
		})
		if err == nil {
			for _, row := range rows {
				capabilities, err := s.queries.ListDeviceCapabilities(ctx, row.ID)
				if err != nil {
					return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
				}
				items = append(items, fromProjectRow(row, capabilities))
			}
		}
	default:
		rows, err := s.queries.ListDevicesByWorkspace(ctx, input.WorkspaceID)
		if err == nil {
			for _, row := range rows {
				capabilities, err := s.queries.ListDeviceCapabilities(ctx, row.ID)
				if err != nil {
					return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
				}
				items = append(items, fromWorkspaceRow(row, capabilities))
			}
		}
	}
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list devices", err)
	}
	return s.withInteractions(ctx, items)
}

func (s *Service) ListDemoShowcase(ctx context.Context, userID uuid.UUID, projectID, siteID *uuid.UUID) ([]Device, error) {
	rows, err := s.db.Query(ctx, `SELECT dsd.device_id FROM demo_showcase_devices dsd WHERE dsd.user_id=$1 AND ($2::uuid IS NULL OR dsd.project_id=$2) AND ($3::uuid IS NULL OR dsd.site_id=$3) ORDER BY dsd.created_at DESC`, userID, projectID, siteID)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list demo showcase devices", err)
	}
	defer rows.Close()
	items := []Device{}
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		item, err := s.GetDemoShowcase(ctx, userID, id)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Service) GetDemoShowcase(ctx context.Context, userID, deviceID uuid.UUID) (Device, error) {
	var workspaceID uuid.UUID
	var projectID, siteID *uuid.UUID
	var workspaceName, projectName, siteName, demoName string
	err := s.db.QueryRow(ctx, `SELECT dsd.workspace_id,dsd.project_id,dsd.site_id,COALESCE(w.name,''),COALESCE(p.name,''),COALESCE(st.name,''),
		COALESCE(CASE WHEN dsd.device_id=$2 THEN dsd.demo_name END,'')
		FROM demo_showcase_devices dsd
		LEFT JOIN workspaces w ON w.id=dsd.workspace_id
		LEFT JOIN projects p ON p.id=dsd.project_id
		LEFT JOIN sites st ON st.id=dsd.site_id
		WHERE dsd.user_id=$1 AND (dsd.device_id=$2 OR EXISTS (
			SELECT 1 FROM device_relations dr
			WHERE dr.parent_device_id=dsd.device_id AND dr.child_device_id=$2
				AND dr.relation_type='gateway_node' AND dr.status='active'
		))
		ORDER BY (dsd.device_id=$2) DESC
		LIMIT 1`, userID, deviceID).Scan(&workspaceID, &projectID, &siteID, &workspaceName, &projectName, &siteName, &demoName)
	if errors.Is(err, pgx.ErrNoRows) {
		return Device{}, apperr.New(apperr.KindNotFound, "demo device not found")
	}
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "get demo device placement", err)
	}
	item, err := s.Get(ctx, deviceID)
	if apperr.KindOf(err) == apperr.KindNotFound {
		item, err = s.GetAsset(ctx, deviceID)
	}
	if err != nil {
		return Device{}, err
	}
	if demoName != "" {
		item.Name = demoName
	}
	item.AssignmentID = nil
	item.WorkspaceID = &workspaceID
	item.WorkspaceName = stringPointer(workspaceName)
	item.ProjectID = projectID
	item.SiteID = siteID
	item.ProjectName = stringPointer(projectName)
	item.SiteName = stringPointer(siteName)
	item.SourceWorkspaceName = ""
	item.SourceProjectName = ""
	item.SourceSiteName = ""
	item.AssignedByName = ""
	if err := s.db.QueryRow(ctx, `SELECT count(*) FROM device_relations WHERE parent_device_id=$1 AND relation_type='gateway_node' AND status='active'`, deviceID).Scan(&item.ChildCount); err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "count demo device children", err)
	}
	return s.withInteraction(ctx, item)
}

func (s *Service) UpdateDemoPlacement(ctx context.Context, input DemoPlacementInput) (Device, error) {
	if input.UserID == uuid.Nil || input.DeviceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "demo user and device are required")
	}
	current, err := s.GetDemoShowcase(ctx, input.UserID, input.DeviceID)
	if err != nil {
		return Device{}, err
	}
	projectID, siteID := current.ProjectID, current.SiteID
	if input.ProjectIDSet {
		projectID = input.ProjectID
	}
	if input.SiteIDSet {
		siteID = input.SiteID
	}
	if projectID == nil {
		siteID = nil
	}
	if projectID != nil {
		var valid bool
		err = s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM projects WHERE id=$1 AND workspace_id=$2 AND status='active')`, *projectID, *current.WorkspaceID).Scan(&valid)
		if err != nil {
			return Device{}, apperr.Wrap(apperr.KindInternal, "validate demo project", err)
		}
		if !valid {
			return Device{}, apperr.New(apperr.KindInvalidArgument, "project does not belong to demo workspace")
		}
	}
	if siteID != nil {
		var valid bool
		err = s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sites WHERE id=$1 AND workspace_id=$2 AND project_id=$3 AND status='active')`, *siteID, *current.WorkspaceID, projectID).Scan(&valid)
		if err != nil {
			return Device{}, apperr.Wrap(apperr.KindInternal, "validate demo site", err)
		}
		if !valid {
			return Device{}, apperr.New(apperr.KindInvalidArgument, "site does not belong to demo project")
		}
	}
	updated, err := s.db.Exec(ctx, `UPDATE demo_showcase_devices SET project_id=$3,site_id=$4 WHERE user_id=$1 AND device_id=$2`, input.UserID, input.DeviceID, projectID, siteID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "update demo device placement", err)
	}
	if updated.RowsAffected() == 0 {
		return Device{}, apperr.New(apperr.KindPermissionDenied, "只能为直接选择的演示设备设置演示位置")
	}
	return s.GetDemoShowcase(ctx, input.UserID, input.DeviceID)
}

func (s *Service) UpdateDemoName(ctx context.Context, userID, deviceID uuid.UUID, name string) (Device, error) {
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > 100 || strings.ContainsRune(name, 0) {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "演示名称最多 100 个字符")
	}
	// A node inherited through a gateway cannot be renamed via its parent.
	result, err := s.db.Exec(ctx, `UPDATE demo_showcase_devices SET demo_name=NULLIF($3,'')
		WHERE user_id=$1 AND device_id=$2`, userID, deviceID, name)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "update demo alias", err)
	}
	if result.RowsAffected() == 0 {
		return Device{}, apperr.New(apperr.KindPermissionDenied, "只能为直接选择的演示设备设置演示名称")
	}
	return s.GetDemoShowcase(ctx, userID, deviceID)
}

func (s *Service) RemoveDemoReference(ctx context.Context, userID, deviceID uuid.UUID) error {
	result, err := s.db.Exec(ctx, `DELETE FROM demo_showcase_devices WHERE user_id=$1 AND device_id=$2`, userID, deviceID)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "remove demo device reference", err)
	}
	if result.RowsAffected() == 0 {
		return apperr.New(apperr.KindNotFound, "demo device reference not found")
	}
	return nil
}

func stringPointer(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func (s *Service) ListSystemAssets(ctx context.Context) ([]Device, error) {
	rows, err := s.queries.ListSystemDeviceAssets(ctx)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list system device assets", err)
	}
	items := make([]Device, 0, len(rows))
	for _, row := range rows {
		capabilities, err := s.queries.ListDeviceCapabilities(ctx, row.ID)
		if err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
		}
		item := fromSystemAssetRow(row, capabilities)
		items = append(items, item)
	}
	return s.withInteractions(ctx, items)
}

func (s *Service) ListLifecycle(ctx context.Context, deviceID uuid.UUID) (DeviceLifecycle, error) {
	if deviceID == uuid.Nil {
		return DeviceLifecycle{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	deviceRow, err := s.queries.GetDevice(ctx, deviceID)
	if err != nil {
		return DeviceLifecycle{}, mapNotFoundOrInternal(err, "device not found")
	}
	capabilities, err := s.queries.ListDeviceCapabilities(ctx, deviceID)
	if err != nil {
		return DeviceLifecycle{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	rows, err := s.queries.ListDeviceLifecycleEvents(ctx, deviceID)
	if err != nil {
		return DeviceLifecycle{}, apperr.Wrap(apperr.KindInternal, "list device lifecycle events", err)
	}
	events := make([]DeviceLifecycleEvent, 0, len(rows))
	for _, row := range rows {
		events = append(events, lifecycleEventFromSQL(row))
	}
	item, err := s.withInteraction(ctx, fromSQL(deviceRow, capabilities))
	if err != nil {
		return DeviceLifecycle{}, err
	}
	return DeviceLifecycle{
		Device: item,
		Events: events,
	}, nil
}

func (s *Service) UpdateLifecycle(ctx context.Context, input UpdateLifecycleInput) (DeviceLifecycle, error) {
	if input.DeviceID == uuid.Nil {
		return DeviceLifecycle{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return DeviceLifecycle{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	lifecycleStatus := strings.TrimSpace(input.LifecycleStatus)
	if !isValidDeviceLifecycleStatus(lifecycleStatus) {
		return DeviceLifecycle{}, apperr.New(apperr.KindInvalidArgument, "invalid lifecycle_status")
	}
	if s.db == nil {
		return DeviceLifecycle{}, apperr.New(apperr.KindInternal, "database is not configured")
	}
	occurredAt := time.Now().UTC()
	if input.OccurredAt != nil {
		occurredAt = input.OccurredAt.UTC()
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return DeviceLifecycle{}, apperr.Wrap(apperr.KindInternal, "begin update lifecycle transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()
	q := s.queries.WithTx(tx)

	if _, err := q.LockDeviceProfileUploads(ctx, input.DeviceID); err != nil {
		return DeviceLifecycle{}, mapNotFoundOrInternal(err, "device not found")
	}
	current, err := q.GetDevice(ctx, input.DeviceID)
	if err != nil {
		return DeviceLifecycle{}, mapNotFoundOrInternal(err, "device not found")
	}
	fromStatus := current.LifecycleStatus
	if fromStatus == "retired" {
		return DeviceLifecycle{}, apperr.New(apperr.KindConflict, "已退役设备不可重新启用")
	}
	if lifecycleStatus == "online" && current.Status != "active" {
		return DeviceLifecycle{}, apperr.New(apperr.KindConflict, "请先启用设备")
	}
	if lifecycleStatus == "inbound" && fromStatus == "online" {
		if !input.ReturnToStock || !input.Administrator || strings.TrimSpace(input.Note) == "" {
			return DeviceLifecycle{}, apperr.New(apperr.KindConflict, "请使用回收入库操作并填写原因")
		}
		if current.DeviceType == "gateway_node" {
			return DeviceLifecycle{}, apperr.New(apperr.KindConflict, "组网节点随网关管理")
		}
		_, err = tx.Exec(ctx, `INSERT INTO device_returns(device_id,workspace_id,dossier,profile,reason,admin_id)
 SELECT d.id,(SELECT workspace_id FROM device_assignments WHERE device_id=d.id ORDER BY assigned_at DESC LIMIT 1),to_jsonb(i),to_jsonb(p),$2,$3 FROM devices d LEFT JOIN device_installation_records i ON i.device_id=d.id LEFT JOIN device_profiles p ON p.device_id=d.id WHERE d.id=$1`, input.DeviceID, input.Note, input.ActorUserID)
		if err != nil {
			return DeviceLifecycle{}, err
		}
		if _, err = tx.Exec(ctx, `UPDATE device_assignments SET status='removed',unassigned_at=now(),updated_at=now() WHERE device_id=$1 AND status='active'`, input.DeviceID); err != nil {
			return DeviceLifecycle{}, err
		}
		if _, err = tx.Exec(ctx, `UPDATE device_installation_records SET installed_on=NULL,installer_id=NULL,installation_mode='vendor',contact_name='',contact_phone='',organization='',project_name='',updated_by=$2,updated_at=now() WHERE device_id=$1`, input.DeviceID, input.ActorUserID); err != nil {
			return DeviceLifecycle{}, err
		}
		input.Note = "回收入库：" + input.Note
	} else if input.ReturnToStock {
		return DeviceLifecycle{}, apperr.New(apperr.KindConflict, "仅在役设备可回收入库")
	}
	if lifecycleStatus == "retired" && strings.TrimSpace(input.Note) == "" {
		return DeviceLifecycle{}, apperr.New(apperr.KindInvalidArgument, "请填写退役原因")
	}
	if occurredAt.After(time.Now().Add(time.Minute)) {
		return DeviceLifecycle{}, apperr.New(apperr.KindInvalidArgument, "状态生效时间不能晚于当前时间")
	}
	updated, err := q.UpdateDeviceLifecycle(ctx, sqlc.UpdateDeviceLifecycleParams{
		ID:              input.DeviceID,
		LifecycleStatus: lifecycleStatus,
		LifecycleUpdatedAt: pgtype.Timestamptz{
			Time:  occurredAt,
			Valid: true,
		},
	})
	if err != nil {
		return DeviceLifecycle{}, mapWriteError(err, "update device lifecycle")
	}
	var actorUserID *uuid.UUID
	var adminID *uuid.UUID
	if input.Administrator {
		adminID = &input.ActorUserID
	} else {
		actorUserID = &input.ActorUserID
	}
	if _, err := q.CreateDeviceLifecycleEvent(ctx, sqlc.CreateDeviceLifecycleEventParams{
		DeviceID:    input.DeviceID,
		FromStatus:  nullableTrimmedString(fromStatus),
		ToStatus:    lifecycleStatus,
		OccurredAt:  pgtype.Timestamptz{Time: occurredAt, Valid: true},
		Note:        nullableTrimmedString(input.Note),
		ActorUserID: actorUserID,
		AdminID:     adminID,
	}); err != nil {
		return DeviceLifecycle{}, mapWriteError(err, "create device lifecycle event")
	}
	if lifecycleStatus == "retired" {
		if _, err := tx.Exec(ctx, `INSERT INTO device_installation_records(device_id,retired_on,retirement_reason) VALUES($1,$2,$3) ON CONFLICT(device_id) DO UPDATE SET retired_on=EXCLUDED.retired_on,retirement_reason=EXCLUDED.retirement_reason,updated_at=now()`, input.DeviceID, occurredAt.In(time.FixedZone("Asia/Shanghai", 8*60*60)).Format("2006-01-02"), input.Note); err != nil {
			return DeviceLifecycle{}, err
		}
	}
	capabilities, err := q.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return DeviceLifecycle{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	rows, err := q.ListDeviceLifecycleEvents(ctx, input.DeviceID)
	if err != nil {
		return DeviceLifecycle{}, apperr.Wrap(apperr.KindInternal, "list device lifecycle events", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return DeviceLifecycle{}, apperr.Wrap(apperr.KindInternal, "commit update lifecycle transaction", err)
	}
	committed = true

	events := make([]DeviceLifecycleEvent, 0, len(rows))
	for _, row := range rows {
		events = append(events, lifecycleEventFromSQL(row))
	}
	item, err := s.withInteraction(ctx, fromSQL(updated, capabilities))
	if err != nil {
		return DeviceLifecycle{}, err
	}
	return DeviceLifecycle{
		Device: item,
		Events: events,
	}, nil
}

func (s *Service) ListCapabilities(ctx context.Context, deviceID uuid.UUID) ([]string, error) {
	if deviceID == uuid.Nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if _, err := s.queries.GetDevice(ctx, deviceID); err != nil {
		return nil, mapNotFoundOrInternal(err, "device not found")
	}
	capabilities, err := s.queries.ListDeviceCapabilities(ctx, deviceID)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	return capabilities, nil
}

func (s *Service) ListCapabilityDefinitions(ctx context.Context) ([]DeviceCapabilityDefinition, error) {
	rows, err := s.queries.ListDeviceCapabilityDefinitions(ctx)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list device capability definitions", err)
	}
	items := make([]DeviceCapabilityDefinition, 0, len(rows))
	for _, row := range rows {
		items = append(items, capabilityDefinitionFromSQL(row))
	}
	return items, nil
}

func (s *Service) CreateCapabilityDefinition(ctx context.Context, input CreateCapabilityDefinitionInput) (DeviceCapabilityDefinition, error) {
	code, name, status, sortOrder, err := normalizeCapabilityDefinitionInput(input.Code, input.Name, input.Status, input.SortOrder)
	if err != nil {
		return DeviceCapabilityDefinition{}, err
	}
	created, err := s.queries.CreateDeviceCapabilityDefinition(ctx, sqlc.CreateDeviceCapabilityDefinitionParams{
		Code:      code,
		Name:      name,
		Status:    status,
		SortOrder: sortOrder,
	})
	if err != nil {
		return DeviceCapabilityDefinition{}, mapWriteError(err, "create device capability definition")
	}
	return capabilityDefinitionFromSQL(created), nil
}

func (s *Service) UpdateCapabilityDefinition(ctx context.Context, input UpdateCapabilityDefinitionInput) (DeviceCapabilityDefinition, error) {
	code, name, status, sortOrder, err := normalizeCapabilityDefinitionInput(input.Code, input.Name, input.Status, input.SortOrder)
	if err != nil {
		return DeviceCapabilityDefinition{}, err
	}
	updated, err := s.queries.UpdateDeviceCapabilityDefinition(ctx, sqlc.UpdateDeviceCapabilityDefinitionParams{
		Code:      code,
		Name:      name,
		Status:    status,
		SortOrder: sortOrder,
	})
	if err != nil {
		return DeviceCapabilityDefinition{}, mapNotFoundOrInternal(err, "device capability definition not found")
	}
	return capabilityDefinitionFromSQL(updated), nil
}

func (s *Service) ListSystemRoles(ctx context.Context) ([]SystemRoleDefinition, error) {
	rows, err := s.queries.ListSystemRoles(ctx)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list system roles", err)
	}
	items := make([]SystemRoleDefinition, 0, len(rows))
	for _, row := range rows {
		items = append(items, systemRoleDefinitionFromSQL(row))
	}
	return items, nil
}

func (s *Service) UpdateSystemRole(ctx context.Context, input UpdateSystemRoleInput) (SystemRoleDefinition, error) {
	code := strings.TrimSpace(input.Code)
	name := strings.TrimSpace(input.Name)
	if code == "" {
		return SystemRoleDefinition{}, apperr.New(apperr.KindInvalidArgument, "role code is required")
	}
	if name == "" {
		return SystemRoleDefinition{}, apperr.New(apperr.KindInvalidArgument, "role name is required")
	}
	updated, err := s.queries.UpdateSystemRoleName(ctx, sqlc.UpdateSystemRoleNameParams{
		Code: code,
		Name: name,
	})
	if err != nil {
		return SystemRoleDefinition{}, mapNotFoundOrInternal(err, "system role not found")
	}
	return systemRoleDefinitionFromSQL(updated), nil
}

func (s *Service) UpdateCapabilities(ctx context.Context, input UpdateCapabilitiesInput) ([]string, error) {
	if input.DeviceID == uuid.Nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	capabilities, err := normalizeCapabilities(input.Capabilities)
	if err != nil {
		return nil, err
	}
	if s.db == nil {
		return nil, apperr.New(apperr.KindInternal, "database is not configured")
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "begin update capabilities transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()
	q := s.queries.WithTx(tx)
	if _, err := q.GetDevice(ctx, input.DeviceID); err != nil {
		return nil, mapNotFoundOrInternal(err, "device not found")
	}
	if err := validateCapabilityCodes(ctx, q, capabilities); err != nil {
		return nil, err
	}
	if err := saveOperations(ctx, tx, input.DeviceID, capabilities, input.OperationOverrides, input.AppendOnly); err != nil {
		return nil, err
	}
	if input.AppendOnly {
		for _, code := range capabilities {
			if deviceclassification.IsOperation(code) {
				continue
			}
			_, err := q.AddDeviceCapability(ctx, sqlc.AddDeviceCapabilityParams{DeviceID: input.DeviceID, CapabilityCode: code})
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return nil, mapWriteError(err, "append device capability")
			}
		}
	} else if err := replaceCapabilities(ctx, q, input.DeviceID, capabilities); err != nil {
		return nil, err
	}
	updated, err := q.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "commit update capabilities transaction", err)
	}
	committed = true
	return updated, nil
}

func (s *Service) ListAdminChildren(ctx context.Context, parentDeviceID uuid.UUID) ([]DeviceChild, error) {
	if parentDeviceID == uuid.Nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	rows, err := s.queries.ListActiveDeviceChildren(ctx, parentDeviceID)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list device children", err)
	}
	items := make([]DeviceChild, 0, len(rows))
	for _, row := range rows {
		capabilities, err := s.queries.ListDeviceCapabilities(ctx, row.DeviceID)
		if err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
		}
		items = append(items, fromActiveChildRow(row, capabilities))
	}
	return s.withChildInteractions(ctx, items)
}

func (s *Service) ListVisibleChildren(ctx context.Context, parentDeviceID uuid.UUID) ([]DeviceChild, error) {
	if parentDeviceID == uuid.Nil {
		return nil, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	rows, err := s.queries.ListVisibleDeviceChildren(ctx, parentDeviceID)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "list device children", err)
	}
	items := make([]DeviceChild, 0, len(rows))
	for _, row := range rows {
		capabilities, err := s.queries.ListDeviceCapabilities(ctx, row.DeviceID)
		if err != nil {
			return nil, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
		}
		items = append(items, fromVisibleChildRow(row, capabilities))
	}
	return s.withChildInteractions(ctx, items)
}

func (s *Service) AddChild(ctx context.Context, input AddChildInput) (DeviceRelation, error) {
	if input.ParentDeviceID == uuid.Nil {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "parent device id is required")
	}
	if input.ChildDeviceID == uuid.Nil {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "child device id is required")
	}
	if input.ParentDeviceID == input.ChildDeviceID {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "parent and child device must be different")
	}
	if input.ActorUserID == uuid.Nil {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	if s.db == nil {
		return DeviceRelation{}, apperr.New(apperr.KindInternal, "database is not configured")
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return DeviceRelation{}, apperr.Wrap(apperr.KindInternal, "begin add device child transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()
	q := s.queries.WithTx(tx)

	parent, err := q.GetDevice(ctx, input.ParentDeviceID)
	if err != nil {
		return DeviceRelation{}, mapNotFoundOrInternal(err, "parent device not found")
	}
	child, err := q.GetDevice(ctx, input.ChildDeviceID)
	if err != nil {
		return DeviceRelation{}, mapNotFoundOrInternal(err, "child device not found")
	}
	if parent.Status != "active" || child.Status != "active" || parent.LifecycleStatus == "retired" || child.LifecycleStatus == "retired" {
		return DeviceRelation{}, apperr.New(apperr.KindConflict, "停用或退役的网关或节点不能建立关联")
	}
	if parent.DeviceType == "gateway_node" {
		return DeviceRelation{}, apperr.New(apperr.KindConflict, "node device cannot be used as a gateway")
	}
	if child.DeviceType == "gateway" {
		return DeviceRelation{}, apperr.New(apperr.KindConflict, "gateway device cannot be used as a child node")
	}

	parentRef, err := q.GetNumericDeviceSourceRefByDevice(ctx, input.ParentDeviceID)
	if err != nil {
		return DeviceRelation{}, mapNotFoundOrInternal(err, "parent device source ref not found")
	}
	childRef, err := q.GetNumericDeviceSourceRefByDevice(ctx, input.ChildDeviceID)
	if err != nil {
		return DeviceRelation{}, mapNotFoundOrInternal(err, "child device source ref not found")
	}
	if parentRef.DataSourceID != childRef.DataSourceID || parentRef.AdapterCode != childRef.AdapterCode {
		return DeviceRelation{}, apperr.New(apperr.KindConflict, "parent and child device must come from the same data source")
	}

	parentParents, err := q.ListDeviceRelationsByChild(ctx, sqlc.ListDeviceRelationsByChildParams{
		ChildDeviceID: input.ParentDeviceID,
		RelationType:  "gateway_node",
	})
	if err != nil {
		return DeviceRelation{}, apperr.Wrap(apperr.KindInternal, "list parent device parents", err)
	}
	if len(parentParents) > 0 {
		return DeviceRelation{}, apperr.New(apperr.KindConflict, "node device cannot be used as a gateway")
	}

	childChildren, err := q.ListDeviceRelationsByParent(ctx, sqlc.ListDeviceRelationsByParentParams{
		ParentDeviceID: input.ChildDeviceID,
		RelationType:   "gateway_node",
	})
	if err != nil {
		return DeviceRelation{}, apperr.Wrap(apperr.KindInternal, "list child device children", err)
	}
	if len(childChildren) > 0 {
		return DeviceRelation{}, apperr.New(apperr.KindConflict, "gateway device cannot be used as a child node")
	}

	childParents, err := q.ListDeviceRelationsByChild(ctx, sqlc.ListDeviceRelationsByChildParams{
		ChildDeviceID: input.ChildDeviceID,
		RelationType:  "gateway_node",
	})
	if err != nil {
		return DeviceRelation{}, apperr.Wrap(apperr.KindInternal, "list child device parents", err)
	}
	for _, relation := range childParents {
		if relation.ParentDeviceID != input.ParentDeviceID {
			return DeviceRelation{}, apperr.New(apperr.KindConflict, "child device is already assigned to another gateway")
		}
	}

	relation, err := q.UpsertDeviceRelation(ctx, sqlc.UpsertDeviceRelationParams{
		ParentDeviceID:         input.ParentDeviceID,
		ChildDeviceID:          input.ChildDeviceID,
		RelationType:           "gateway_node",
		DataSourceID:           parentRef.DataSourceID,
		ExternalParentDeviceID: parentRef.ExternalDeviceID,
		ExternalChildDeviceID:  childRef.ExternalDeviceID,
	})
	if err != nil {
		return DeviceRelation{}, mapWriteError(err, "upsert device relation")
	}
	if parent.DeviceType != "gateway" {
		if _, err := q.UpdateDeviceType(ctx, sqlc.UpdateDeviceTypeParams{
			ID:         input.ParentDeviceID,
			DeviceType: "gateway",
		}); err != nil {
			return DeviceRelation{}, mapWriteError(err, "update parent device type")
		}
	}
	if child.DeviceType != "gateway_node" {
		if _, err := q.UpdateDeviceType(ctx, sqlc.UpdateDeviceTypeParams{
			ID:         input.ChildDeviceID,
			DeviceType: "gateway_node",
		}); err != nil {
			return DeviceRelation{}, mapWriteError(err, "update child device type")
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return DeviceRelation{}, apperr.Wrap(apperr.KindInternal, "commit add device child transaction", err)
	}
	committed = true
	return relationFromUpsertRow(relation), nil
}

func (s *Service) RemoveChild(ctx context.Context, input RemoveChildInput) (DeviceRelation, error) {
	if input.ParentDeviceID == uuid.Nil {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "parent device id is required")
	}
	if input.ChildDeviceID == uuid.Nil {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "child device id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return DeviceRelation{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	relation, err := s.queries.MarkDeviceRelationRemovedByDevices(ctx, sqlc.MarkDeviceRelationRemovedByDevicesParams{
		ParentDeviceID: input.ParentDeviceID,
		ChildDeviceID:  input.ChildDeviceID,
	})
	if err != nil {
		return DeviceRelation{}, mapNotFoundOrInternal(err, "device relation not found")
	}
	return relationFromSQL(relation), nil
}

func (s *Service) Update(ctx context.Context, input UpdateInput) (Device, error) {
	if input.DeviceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}

	current, err := s.queries.GetDeviceWithActiveAssignment(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}

	projectID := current.ProjectID
	if input.ProjectID != nil {
		projectID = input.ProjectID
	}
	siteID := current.SiteID
	if input.SiteID != nil {
		siteID = input.SiteID
	}
	if siteID != nil && projectID == nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "project_id is required when site_id is set")
	}
	if input.ProductID != nil || input.Name != nil || input.Status != nil || input.Capabilities != nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "only project_id and site_id can be updated by workspace users")
	}

	capabilities, err := s.queries.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}

	assignment, err := s.queries.UpdateDeviceAssignment(ctx, sqlc.UpdateDeviceAssignmentParams{
		ID:        current.AssignmentID,
		ProjectID: projectID,
		SiteID:    siteID,
	})
	if err != nil {
		return Device{}, mapWriteError(err, "update device")
	}
	device, err := s.queries.GetDevice(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	return s.withInteraction(ctx, fromSQLWithAssignment(device, assignment, capabilities))
}

func checkAssignment(ctx context.Context, tx pgx.Tx, id, workspace uuid.UUID) error {
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT status='active' AND lifecycle_status<>'retired' AND NOT EXISTS(SELECT FROM device_returns r WHERE r.device_id=d.id AND r.workspace_id IS DISTINCT FROM $2) FROM devices d WHERE id=$1 FOR UPDATE`, id, workspace).Scan(&allowed)
	if err != nil {
		return mapNotFoundOrInternal(err, "device not found")
	}
	if !allowed {
		return apperr.New(apperr.KindConflict, "停用、退役或跨组织回收的设备不能分配，请先核对历史数据归属")
	}
	return nil
}

func (s *Service) AdminUpdate(ctx context.Context, input AdminUpdateInput) (Device, error) {
	if input.ProductID != nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "product identifier is set during device creation and cannot be edited")
	}
	if input.ICCID != nil {
		normalized, err := NormalizeICCID(*input.ICCID)
		if err != nil {
			return Device{}, err
		}
		input.ICCID = &normalized
	}
	if input.DeviceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.Name != nil && strings.TrimSpace(*input.Name) == "" {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device name is required")
	}
	if input.Status != nil && !isValidDeviceStatus(strings.TrimSpace(*input.Status)) {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "invalid device status")
	}
	if input.DeviceType != nil && !isValidDeviceType(strings.TrimSpace(*input.DeviceType)) {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "invalid device_type")
	}
	var normalizedCapabilities []string
	if input.Capabilities != nil {
		var err error
		normalizedCapabilities, err = normalizeCapabilities(*input.Capabilities)
		if err != nil {
			return Device{}, err
		}
	}
	if s.db == nil {
		return Device{}, apperr.New(apperr.KindInternal, "database is not configured")
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "begin admin update device transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()
	q := s.queries.WithTx(tx)

	if _, err := q.LockDeviceProfileUploads(ctx, input.DeviceID); err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	current, err := q.GetDevice(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	if input.Capabilities != nil {
		if err := validateCapabilityCodes(ctx, q, normalizedCapabilities); err != nil {
			return Device{}, err
		}
	}

	productID := current.ProductID
	if input.ProductID != nil {
		productID = nullableTrimmedString(*input.ProductID)
	}
	name := current.Name
	if input.Name != nil {
		name = strings.TrimSpace(*input.Name)
		if current.DeviceType == "gateway_node" {
			name, err = nodeprofile.Normalize(*input.Name, ctx)
			if err != nil {
				return Device{}, err
			}
		}

	}
	status := current.Status
	if input.Status != nil {
		status = strings.TrimSpace(*input.Status)
	}
	if status != current.Status {
		if current.LifecycleStatus == "retired" {
			return Device{}, apperr.New(apperr.KindConflict, "已退役设备不可重新启用")
		}
		reason := strings.TrimSpace(input.StatusReason)
		if (status == "disabled" && reason == "") || len([]rune(reason)) > 500 {
			return Device{}, apperr.New(apperr.KindInvalidArgument, "请填写停用原因，最多500字")
		}
		if _, err := tx.Exec(ctx, "INSERT INTO device_platform_events(device_id,status,reason,actor_id) VALUES($1,$2,$3,$4)", input.DeviceID, status, reason, input.Actor); err != nil {
			return Device{}, err
		}
	}

	updated, err := q.UpdateDevice(ctx, sqlc.UpdateDeviceParams{
		ID:        input.DeviceID,
		ProductID: productID,
		Name:      name,
		Status:    status,
	})
	if err != nil {
		return Device{}, mapWriteError(err, "update device")
	}

	if input.HardwareSN != nil {
		sn := strings.TrimSpace(*input.HardwareSN)
		if len(sn) > 128 {
			return Device{}, apperr.New(apperr.KindInvalidArgument, "hardware SN must be at most 128 bytes")
		}
		if _, err := tx.Exec(ctx, "UPDATE devices SET hardware_sn=NULLIF($2,'') WHERE id=$1", input.DeviceID, sn); err != nil {
			return Device{}, apperr.Wrap(apperr.KindInternal, "update hardware SN", err)
		}
	}
	if input.ICCID != nil {
		if _, err := tx.Exec(ctx, "UPDATE devices SET iccid=NULLIF($2, '') WHERE id=$1", input.DeviceID, *input.ICCID); err != nil {
			return Device{}, apperr.Wrap(apperr.KindInternal, "update device ICCID", err)
		}
	}
	if input.ProductModelIDSet || input.ProductModelID != nil {
		if input.ProductModelID != nil && (updated.ProductModelID == nil || *updated.ProductModelID != *input.ProductModelID) {
			sourceFamily, err := deviceclassification.DeviceSourceFamily(ctx, tx, input.DeviceID)
			if err != nil {
				return Device{}, err
			}
			if err := deviceclassification.ValidateProductModel(ctx, tx, *input.ProductModelID, "device", sourceFamily); err != nil {
				return Device{}, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE devices SET product_model_id=$2, updated_at=now() WHERE id=$1`, input.DeviceID, input.ProductModelID); err != nil {
			return Device{}, apperr.Wrap(apperr.KindInternal, "update device product", err)
		}
	}

	if input.DeviceType != nil {
		deviceType := strings.TrimSpace(*input.DeviceType)
		if err := validateDeviceTypeForRelations(ctx, q, input.DeviceID, deviceType); err != nil {
			return Device{}, err
		}
		if updated.DeviceType != deviceType {
			updated, err = q.UpdateDeviceType(ctx, sqlc.UpdateDeviceTypeParams{
				ID:         input.DeviceID,
				DeviceType: deviceType,
			})
			if err != nil {
				return Device{}, mapWriteError(err, "update device type")
			}
		}
	}

	if input.Capabilities != nil {
		if err := saveOperations(ctx, tx, input.DeviceID, normalizedCapabilities, nil, false); err != nil {
			return Device{}, err
		}
		if err := replaceCapabilities(ctx, q, input.DeviceID, normalizedCapabilities); err != nil {
			return Device{}, err
		}
	}
	capabilities, err := q.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}

	assignment, err := q.GetActiveDeviceAssignment(ctx, input.DeviceID)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			return Device{}, mapNotFoundOrInternal(err, "active device assignment not found")
		}
		if err := tx.Commit(ctx); err != nil {
			return Device{}, apperr.Wrap(apperr.KindInternal, "commit admin update device transaction", err)
		}
		committed = true
		return s.withInteraction(ctx, fromSQL(updated, capabilities))
	}
	if err := tx.Commit(ctx); err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "commit admin update device transaction", err)
	}
	committed = true
	return s.withInteraction(ctx, fromSQLWithAssignment(updated, assignment, capabilities))
}

func (s *Service) Assign(ctx context.Context, input AssignInput) (Device, error) {
	if input.DeviceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.TargetWorkspaceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "target_workspace_id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	if input.SiteID != nil && input.ProjectID == nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "project_id is required when site_id is set")
	}
	if err := s.validateTransferTarget(ctx, input.TargetWorkspaceID, input.ProjectID, input.SiteID); err != nil {
		return Device{}, err
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "begin assign device transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()

	q := s.queries.WithTx(tx)
	device, err := q.GetDevice(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	if err = checkAssignment(ctx, tx, input.DeviceID, input.TargetWorkspaceID); err != nil {
		return Device{}, err
	}
	if device.DeviceType == "gateway_node" {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "gateway node inherits assignment from its gateway")
	}

	assignment, err := assignDeviceInTx(ctx, q, assignDeviceInTxInput{
		DeviceID:          input.DeviceID,
		TargetWorkspaceID: input.TargetWorkspaceID,
		ProjectID:         input.ProjectID,
		SiteID:            input.SiteID,
		ActorUserID:       input.ActorUserID,
		AllowTransfer:     true,
	})
	if err != nil {
		return Device{}, err
	}

	device, err = q.GetDevice(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	capabilities, err := q.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "commit assign device transaction", err)
	}
	committed = true
	return s.withInteraction(ctx, fromSQLWithAssignment(device, assignment, capabilities))
}

type assignDeviceInTxInput struct {
	DeviceID          uuid.UUID
	TargetWorkspaceID uuid.UUID
	ProjectID         *uuid.UUID
	SiteID            *uuid.UUID
	ActorUserID       uuid.UUID
	AllowTransfer     bool
}

func assignDeviceInTx(ctx context.Context, q *sqlc.Queries, input assignDeviceInTxInput) (sqlc.DeviceAssignment, error) {
	current, err := q.GetActiveDeviceAssignment(ctx, input.DeviceID)
	hasCurrent := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return sqlc.DeviceAssignment{}, mapNotFoundOrInternal(err, "active device assignment not found")
	}
	if hasCurrent && current.WorkspaceID == input.TargetWorkspaceID {
		assignment, err := q.UpdateDeviceAssignment(ctx, sqlc.UpdateDeviceAssignmentParams{
			ID:        current.ID,
			ProjectID: input.ProjectID,
			SiteID:    input.SiteID,
		})
		if err != nil {
			return sqlc.DeviceAssignment{}, mapWriteError(err, "update device assignment")
		}
		return assignment, nil
	}
	if hasCurrent {
		if !input.AllowTransfer {
			return sqlc.DeviceAssignment{}, apperr.New(apperr.KindConflict, "gateway child device is already assigned to another workspace")
		}
		if _, err := q.CloseActiveDeviceAssignment(ctx, sqlc.CloseActiveDeviceAssignmentParams{
			DeviceID: input.DeviceID,
			Status:   "transferred",
		}); err != nil {
			return sqlc.DeviceAssignment{}, mapWriteError(err, "close active device assignment")
		}
	}
	assignment, err := q.CreateDeviceAssignment(ctx, sqlc.CreateDeviceAssignmentParams{
		DeviceID:       input.DeviceID,
		WorkspaceID:    input.TargetWorkspaceID,
		ProjectID:      input.ProjectID,
		SiteID:         input.SiteID,
		AssignedBy:     &input.ActorUserID,
		AssignedByType: "system_admin",
	})
	if err != nil {
		return sqlc.DeviceAssignment{}, mapWriteError(err, "assign device")
	}
	return assignment, nil
}

func (s *Service) RequestCalibration(ctx context.Context, input CalibrationInput) (DeviceOperation, error) {
	requestJSON, err := buildCalibrationRequest(input.CalibrationType, input.Parameters)
	if err != nil {
		return DeviceOperation{}, err
	}
	return s.createOperation(ctx, createOperationInput{
		DeviceID:           input.DeviceID,
		OperationType:      "calibration",
		RequiredCapability: "calibratable",
		RequestJSON:        requestJSON,
		ActorUserID:        input.ActorUserID,
	})
}

func (s *Service) RequestFirmwareUpgrade(ctx context.Context, input FirmwareUpgradeInput) (DeviceOperation, error) {
	requestJSON, err := buildFirmwareUpgradeRequest(input)
	if err != nil {
		return DeviceOperation{}, err
	}
	return s.createOperation(ctx, createOperationInput{
		DeviceID:           input.DeviceID,
		OperationType:      "firmware_upgrade",
		RequiredCapability: "firmware_update",
		RequestJSON:        requestJSON,
		ActorUserID:        input.ActorUserID,
	})
}

func (s *Service) Transfer(ctx context.Context, input TransferInput) (Device, error) {
	if input.DeviceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.TargetWorkspaceID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "target_workspace_id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	if input.SiteID != nil && input.ProjectID == nil {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "project_id is required when site_id is set")
	}
	if !input.ConfirmDatasetPolicy {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "confirm_dataset_policy is required")
	}
	if input.TransferHistoricalDatasets {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "historical dataset transfer is not supported")
	}

	current, err := s.queries.GetActiveDeviceAssignment(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	if current.WorkspaceID == input.TargetWorkspaceID {
		return Device{}, apperr.New(apperr.KindInvalidArgument, "target workspace must differ from current workspace")
	}
	if err := s.validateTransferTarget(ctx, input.TargetWorkspaceID, input.ProjectID, input.SiteID); err != nil {
		return Device{}, err
	}

	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "begin transfer device transaction", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(ctx)
		}
	}()

	if err = checkAssignment(ctx, tx, input.DeviceID, input.TargetWorkspaceID); err != nil {
		return Device{}, err
	}
	q := s.queries.WithTx(tx)
	if _, err := q.CloseActiveDeviceAssignment(ctx, sqlc.CloseActiveDeviceAssignmentParams{
		DeviceID: input.DeviceID,
		Status:   "transferred",
	}); err != nil {
		return Device{}, mapWriteError(err, "close active device assignment")
	}
	assignment, err := q.CreateDeviceAssignment(ctx, sqlc.CreateDeviceAssignmentParams{
		DeviceID:       input.DeviceID,
		WorkspaceID:    input.TargetWorkspaceID,
		ProjectID:      input.ProjectID,
		SiteID:         input.SiteID,
		AssignedBy:     &input.ActorUserID,
		AssignedByType: "user",
	})
	if err != nil {
		return Device{}, mapWriteError(err, "transfer device")
	}
	device, err := q.GetDevice(ctx, input.DeviceID)
	if err != nil {
		return Device{}, mapNotFoundOrInternal(err, "device not found")
	}
	capabilities, err := q.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Device{}, apperr.Wrap(apperr.KindInternal, "commit transfer device transaction", err)
	}
	committed = true
	return s.withInteraction(ctx, fromSQLWithAssignment(device, assignment, capabilities))
}

func (s *Service) Unbind(ctx context.Context, input UnbindInput) error {
	if input.DeviceID == uuid.Nil {
		return apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}

	_, err := s.queries.CloseActiveDeviceAssignment(ctx, sqlc.CloseActiveDeviceAssignmentParams{
		DeviceID: input.DeviceID,
		Status:   "removed",
	})
	if err != nil {
		return mapNotFoundOrInternal(err, "active device assignment not found")
	}
	return nil
}

func (s *Service) validateTransferTarget(ctx context.Context, workspaceID uuid.UUID, projectID *uuid.UUID, siteID *uuid.UUID) error {
	if _, err := s.queries.GetWorkspace(ctx, workspaceID); err != nil {
		return mapNotFoundOrInternal(err, "target workspace not found")
	}
	if projectID != nil {
		project, err := s.queries.GetProject(ctx, *projectID)
		if err != nil {
			return mapNotFoundOrInternal(err, "target project not found")
		}
		if project.WorkspaceID != workspaceID {
			return apperr.New(apperr.KindInvalidArgument, "target project does not belong to target workspace")
		}
	}
	if siteID != nil {
		site, err := s.queries.GetSite(ctx, *siteID)
		if err != nil {
			return mapNotFoundOrInternal(err, "target site not found")
		}
		if site.WorkspaceID != workspaceID {
			return apperr.New(apperr.KindInvalidArgument, "target site does not belong to target workspace")
		}
		if projectID != nil && site.ProjectID != *projectID {
			return apperr.New(apperr.KindInvalidArgument, "target site does not belong to target project")
		}
	}
	return nil
}

type createOperationInput struct {
	DeviceID           uuid.UUID
	OperationType      string
	RequiredCapability string
	RequestJSON        []byte
	ActorUserID        uuid.UUID
}

func (s *Service) createOperation(ctx context.Context, input createOperationInput) (DeviceOperation, error) {
	if input.DeviceID == uuid.Nil {
		return DeviceOperation{}, apperr.New(apperr.KindInvalidArgument, "device id is required")
	}
	if input.ActorUserID == uuid.Nil {
		return DeviceOperation{}, apperr.New(apperr.KindInvalidArgument, "actor user id is required")
	}
	if !isValidDeviceOperationType(input.OperationType) {
		return DeviceOperation{}, apperr.New(apperr.KindInvalidArgument, "invalid device operation type")
	}
	if len(input.RequestJSON) == 0 {
		input.RequestJSON = []byte("{}")
	}

	assignment, err := s.queries.GetActiveDeviceAssignment(ctx, input.DeviceID)
	if err != nil {
		return DeviceOperation{}, mapNotFoundOrInternal(err, "active device assignment not found")
	}
	capabilities, err := s.queries.ListDeviceCapabilities(ctx, input.DeviceID)
	if err != nil {
		return DeviceOperation{}, apperr.Wrap(apperr.KindInternal, "list device capabilities", err)
	}
	if input.RequiredCapability != "" && !hasCapability(capabilities, input.RequiredCapability) {
		return DeviceOperation{}, apperr.New(apperr.KindInvalidArgument, "device does not support "+input.RequiredCapability)
	}

	created, err := s.queries.CreateDeviceOperation(ctx, sqlc.CreateDeviceOperationParams{
		WorkspaceID:   assignment.WorkspaceID,
		DeviceID:      input.DeviceID,
		OperationType: input.OperationType,
		RequestJson:   input.RequestJSON,
		RequestedBy:   input.ActorUserID,
	})
	if err != nil {
		return DeviceOperation{}, mapWriteError(err, "create device operation")
	}
	return operationFromSQL(created), nil
}

func buildCalibrationRequest(calibrationType string, parameters json.RawMessage) ([]byte, error) {
	calibrationType = strings.TrimSpace(calibrationType)
	if calibrationType == "" {
		return nil, apperr.New(apperr.KindInvalidArgument, "calibration_type is required")
	}

	request := map[string]any{
		"calibration_type": calibrationType,
	}
	normalizedParameters, err := normalizeJSONObject(parameters, "parameters")
	if err != nil {
		return nil, err
	}
	if len(normalizedParameters) > 0 {
		request["parameters"] = json.RawMessage(normalizedParameters)
	}
	return marshalJSONObject(request, "calibration request")
}

func buildFirmwareUpgradeRequest(input FirmwareUpgradeInput) ([]byte, error) {
	firmwareVersion := strings.TrimSpace(input.FirmwareVersion)
	if firmwareVersion == "" {
		return nil, apperr.New(apperr.KindInvalidArgument, "firmware_version is required")
	}

	request := map[string]any{
		"firmware_version": firmwareVersion,
	}
	if packageURI := strings.TrimSpace(input.PackageURI); packageURI != "" {
		request["package_uri"] = packageURI
	}
	if checksum := strings.TrimSpace(input.Checksum); checksum != "" {
		request["checksum"] = checksum
	}
	if input.ScheduledAt != nil {
		if input.ScheduledAt.IsZero() {
			return nil, apperr.New(apperr.KindInvalidArgument, "scheduled_at is invalid")
		}
		request["scheduled_at"] = input.ScheduledAt.UTC().Format(time.RFC3339Nano)
	}
	return marshalJSONObject(request, "firmware upgrade request")
}

func normalizeJSONObject(value json.RawMessage, name string) ([]byte, error) {
	trimmed := bytes.TrimSpace(value)
	if len(trimmed) == 0 {
		return nil, nil
	}
	var object map[string]any
	if err := json.Unmarshal(trimmed, &object); err != nil || object == nil {
		return nil, apperr.New(apperr.KindInvalidArgument, name+" must be a JSON object")
	}
	normalized, err := json.Marshal(object)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "marshal "+name, err)
	}
	return normalized, nil
}

func marshalJSONObject(value map[string]any, name string) ([]byte, error) {
	encoded, err := json.Marshal(value)
	if err != nil {
		return nil, apperr.Wrap(apperr.KindInternal, "marshal "+name, err)
	}
	return encoded, nil
}

func isValidDeviceStatus(status string) bool {
	switch status {
	case "active", "disabled":
		return true
	default:
		return false
	}
}

func isValidDeviceType(value string) bool {
	switch value {
	case "standalone", "gateway", "gateway_node", "camera", "carbon_sink":
		return true
	default:
		return false
	}
}

func isValidDeviceLifecycleStatus(status string) bool {
	switch status {
	case "inbound", "online", "retired":
		return true
	default:
		return false
	}
}

func isValidDeviceOperationType(operationType string) bool {
	switch operationType {
	case "calibration", "firmware_upgrade":
		return true
	default:
		return false
	}
}

func normalizeCapabilities(values []string) ([]string, error) {
	seen := map[string]struct{}{}
	capabilities := make([]string, 0, len(values))
	for _, raw := range values {
		value := strings.TrimSpace(raw)
		if value == "" {
			continue
		}
		if !isValidCapabilityCodeFormat(value) {
			return nil, apperr.New(apperr.KindInvalidArgument, "invalid device capability")
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		capabilities = append(capabilities, value)
	}
	return capabilities, nil
}

func isValidCapabilityCodeFormat(value string) bool {
	if len(value) == 0 || len(value) > 64 {
		return false
	}
	for index, char := range value {
		if index == 0 {
			if char < 'a' || char > 'z' {
				return false
			}
			continue
		}
		if (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char == '_' {
			continue
		}
		return false
	}
	return true
}

func validateCapabilityCodes(ctx context.Context, q *sqlc.Queries, capabilities []string) error {
	if len(capabilities) == 0 {
		return nil
	}
	rows, err := q.ListDeviceCapabilityDefinitionsByCodes(ctx, capabilities)
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "list device capability definitions", err)
	}
	found := map[string]struct{}{}
	for _, row := range rows {
		if row.Status != "active" {
			return apperr.New(apperr.KindInvalidArgument, "device capability is disabled")
		}
		found[row.Code] = struct{}{}
	}
	for _, capability := range capabilities {
		if _, ok := found[capability]; !ok {
			return apperr.New(apperr.KindInvalidArgument, "unknown device capability")
		}
	}
	return nil
}

func normalizeCapabilityDefinitionInput(code string, name string, status string, sortOrder int32) (string, string, string, int32, error) {
	code = strings.TrimSpace(code)
	name = strings.TrimSpace(name)
	status = strings.TrimSpace(status)
	if status == "" {
		status = "active"
	}
	if !isValidCapabilityCodeFormat(code) {
		return "", "", "", 0, apperr.New(apperr.KindInvalidArgument, "invalid capability code")
	}
	if name == "" {
		return "", "", "", 0, apperr.New(apperr.KindInvalidArgument, "capability name is required")
	}
	if !isValidCapabilityDefinitionStatus(status) {
		return "", "", "", 0, apperr.New(apperr.KindInvalidArgument, "invalid capability status")
	}
	return code, name, status, sortOrder, nil
}

func isValidCapabilityDefinitionStatus(status string) bool {
	switch status {
	case "active", "disabled":
		return true
	default:
		return false
	}
}

func validateDeviceTypeForRelations(ctx context.Context, q *sqlc.Queries, deviceID uuid.UUID, deviceType string) error {
	if deviceType == "gateway" {
		parentRelations, err := q.ListDeviceRelationsByChild(ctx, sqlc.ListDeviceRelationsByChildParams{
			ChildDeviceID: deviceID,
			RelationType:  "gateway_node",
		})
		if err != nil {
			return apperr.Wrap(apperr.KindInternal, "list device parent relations", err)
		}
		if len(parentRelations) > 0 {
			return apperr.New(apperr.KindConflict, "gateway node device cannot be changed to gateway while it has a parent gateway")
		}
		return nil
	}

	childRelations, err := q.ListDeviceRelationsByParent(ctx, sqlc.ListDeviceRelationsByParentParams{
		ParentDeviceID: deviceID,
		RelationType:   "gateway_node",
	})
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "list device child relations", err)
	}
	if deviceType == "gateway_node" && len(childRelations) > 0 {
		return apperr.New(apperr.KindConflict, "gateway device cannot be changed to node while it has child nodes")
	}

	parentRelations, err := q.ListDeviceRelationsByChild(ctx, sqlc.ListDeviceRelationsByChildParams{
		ChildDeviceID: deviceID,
		RelationType:  "gateway_node",
	})
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "list device parent relations", err)
	}
	if deviceType == "standalone" && (len(childRelations) > 0 || len(parentRelations) > 0) {
		return apperr.New(apperr.KindConflict, "device with active topology relations cannot be changed to standalone")
	}
	return nil
}

func hasCapability(capabilities []string, required string) bool {
	for _, capability := range capabilities {
		if capability == required {
			return true
		}
	}
	return false
}

func replaceCapabilities(ctx context.Context, q *sqlc.Queries, deviceID uuid.UUID, capabilities []string) error {
	if err := q.DeleteDeviceCapabilities(ctx, deviceID); err != nil {
		return apperr.Wrap(apperr.KindInternal, "delete device capabilities", err)
	}
	for _, capability := range capabilities {
		if deviceclassification.IsOperation(capability) {
			continue
		}
		if _, err := q.AddDeviceCapability(ctx, sqlc.AddDeviceCapabilityParams{
			DeviceID:       deviceID,
			CapabilityCode: capability,
		}); err != nil {
			return mapWriteError(err, "add device capability")
		}
	}
	return nil
}

func operationFromSQL(model sqlc.DeviceOperation) DeviceOperation {
	return DeviceOperation{
		ID:            model.ID,
		WorkspaceID:   model.WorkspaceID,
		DeviceID:      model.DeviceID,
		OperationType: model.OperationType,
		Status:        model.Status,
		Request:       json.RawMessage(model.RequestJson),
		RequestedBy:   model.RequestedBy,
		CreatedAt:     pgTime(model.CreatedAt),
		UpdatedAt:     pgTime(model.UpdatedAt),
	}
}

func lifecycleEventFromSQL(model sqlc.DeviceLifecycleEvent) DeviceLifecycleEvent {
	return DeviceLifecycleEvent{
		ID:          model.ID,
		DeviceID:    model.DeviceID,
		FromStatus:  model.FromStatus,
		ToStatus:    model.ToStatus,
		OccurredAt:  pgTime(model.OccurredAt),
		Note:        model.Note,
		ActorUserID: model.ActorUserID,
		CreatedAt:   pgTime(model.CreatedAt),
	}
}

func capabilityDefinitionFromSQL(model sqlc.DeviceCapabilityDefinition) DeviceCapabilityDefinition {
	return DeviceCapabilityDefinition{
		Code:      model.Code,
		Name:      model.Name,
		Status:    model.Status,
		SortOrder: model.SortOrder,
		CreatedAt: pgTime(model.CreatedAt),
		UpdatedAt: pgTime(model.UpdatedAt),
	}
}

func systemRoleDefinitionFromSQL(model sqlc.Role) SystemRoleDefinition {
	return SystemRoleDefinition{
		ID:        model.ID,
		Code:      model.Code,
		Name:      model.Name,
		CreatedAt: pgTime(model.CreatedAt),
		UpdatedAt: pgTime(model.UpdatedAt),
	}
}

func fromSQL(model sqlc.Device, capabilities []string) Device {
	return Device{
		ID:                 model.ID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.Status,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		Capabilities:       capabilities,
		TopologyRole:       model.DeviceType,
		CreatedAt:          pgTime(model.CreatedAt),
		UpdatedAt:          pgTime(model.UpdatedAt),
	}
}

func fromSQLWithAssignment(model sqlc.Device, assignment sqlc.DeviceAssignment, capabilities []string) Device {
	device := fromSQL(model, capabilities)
	device.AssignmentID = uuidPtr(assignment.ID)
	device.WorkspaceID = uuidPtr(assignment.WorkspaceID)
	device.ProjectID = assignment.ProjectID
	device.SiteID = assignment.SiteID
	device.AssignedBy = assignment.AssignedBy
	device.AssignedAt = pgTimePtr(assignment.AssignedAt)
	return device
}

func fromAssignedSQL(model sqlc.GetDeviceWithActiveAssignmentRow, capabilities []string) Device {
	return Device{
		ID:                 model.ID,
		AssignmentID:       uuidPtr(model.AssignmentID),
		WorkspaceID:        uuidPtr(model.WorkspaceID),
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.Status,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		Capabilities:       capabilities,
		TopologyRole:       model.DeviceType,
		CreatedAt:          pgTime(model.CreatedAt),
		UpdatedAt:          pgTime(model.UpdatedAt),
	}
}

func fromWorkspaceRow(model sqlc.ListDevicesByWorkspaceRow, capabilities []string) Device {
	return Device{
		ID:                 model.ID,
		AssignmentID:       uuidPtr(model.AssignmentID),
		WorkspaceID:        uuidPtr(model.WorkspaceID),
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.Status,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		Capabilities:       capabilities,
		TopologyRole:       model.TopologyRole,
		ChildCount:         model.ChildCount,
		CreatedAt:          pgTime(model.CreatedAt),
		UpdatedAt:          pgTime(model.UpdatedAt),
	}
}

func fromProjectRow(model sqlc.ListDevicesByProjectRow, capabilities []string) Device {
	return Device{
		ID:                 model.ID,
		AssignmentID:       uuidPtr(model.AssignmentID),
		WorkspaceID:        uuidPtr(model.WorkspaceID),
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.Status,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		Capabilities:       capabilities,
		TopologyRole:       model.TopologyRole,
		ChildCount:         model.ChildCount,
		CreatedAt:          pgTime(model.CreatedAt),
		UpdatedAt:          pgTime(model.UpdatedAt),
	}
}

func fromSiteRow(model sqlc.ListDevicesBySiteRow, capabilities []string) Device {
	return Device{
		ID:                 model.ID,
		AssignmentID:       uuidPtr(model.AssignmentID),
		WorkspaceID:        uuidPtr(model.WorkspaceID),
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.Status,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		Capabilities:       capabilities,
		TopologyRole:       model.TopologyRole,
		ChildCount:         model.ChildCount,
		CreatedAt:          pgTime(model.CreatedAt),
		UpdatedAt:          pgTime(model.UpdatedAt),
	}
}

func fromSystemAssetRow(model sqlc.ListSystemDeviceAssetsRow, capabilities []string) Device {
	return Device{
		ID:                 model.ID,
		AssignmentID:       model.AssignmentID,
		WorkspaceID:        model.WorkspaceID,
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.Status,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.TopologyRole,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		WorkspaceName:      model.WorkspaceName,
		ProjectName:        model.ProjectName,
		SiteName:           model.SiteName,
		AssignedByName:     model.AssignedByName,
		SourceFamily:       model.SourceFamily,
		ExternalKey:        model.ExternalKey,
		Capabilities:       capabilities,
		TopologyRole:       model.TopologyRole,
		ChildCount:         model.ChildCount,
		CreatedAt:          pgTime(model.CreatedAt),
		UpdatedAt:          pgTime(model.UpdatedAt),
	}
}

func fromActiveChildRow(model sqlc.ListActiveDeviceChildrenRow, capabilities []string) DeviceChild {
	device := Device{
		ID:                 model.DeviceID,
		AssignmentID:       model.AssignmentID,
		WorkspaceID:        model.WorkspaceID,
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.DeviceStatus,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		Capabilities:       capabilities,
		TopologyRole:       model.DeviceType,
		CreatedAt:          pgTime(model.DeviceCreatedAt),
		UpdatedAt:          pgTime(model.DeviceUpdatedAt),
	}
	return DeviceChild{
		Relation: relationFromActiveChildRow(model),
		Device:   device,
	}
}

func fromVisibleChildRow(model sqlc.ListVisibleDeviceChildrenRow, capabilities []string) DeviceChild {
	device := Device{
		ID:                 model.DeviceID,
		AssignmentID:       uuidPtr(model.AssignmentID),
		WorkspaceID:        uuidPtr(model.WorkspaceID),
		ProjectID:          model.ProjectID,
		SiteID:             model.SiteID,
		ProductID:          model.ProductID,
		SerialNo:           model.SerialNo,
		Name:               model.Name,
		Status:             model.DeviceStatus,
		ActivatedAt:        pgTimePtr(model.ActivatedAt),
		LifecycleStatus:    model.LifecycleStatus,
		LifecycleUpdatedAt: pgTimePtr(model.LifecycleUpdatedAt),
		DeviceType:         model.DeviceType,
		AssignedBy:         model.AssignedBy,
		AssignedAt:         pgTimePtr(model.AssignedAt),
		Capabilities:       capabilities,
		TopologyRole:       model.DeviceType,
		CreatedAt:          pgTime(model.DeviceCreatedAt),
		UpdatedAt:          pgTime(model.DeviceUpdatedAt),
	}
	return DeviceChild{
		Relation: relationFromVisibleChildRow(model),
		Device:   device,
	}
}

func relationFromActiveChildRow(model sqlc.ListActiveDeviceChildrenRow) DeviceRelation {
	return DeviceRelation{
		ID:                     model.ID,
		ParentDeviceID:         model.ParentDeviceID,
		ChildDeviceID:          model.ChildDeviceID,
		RelationType:           model.RelationType,
		DataSourceID:           model.DataSourceID,
		ExternalParentDeviceID: model.ExternalParentDeviceID,
		ExternalChildDeviceID:  model.ExternalChildDeviceID,
		Status:                 model.Status,
		SyncedAt:               pgTime(model.SyncedAt),
		CreatedAt:              pgTime(model.CreatedAt),
		UpdatedAt:              pgTime(model.UpdatedAt),
	}
}

func relationFromVisibleChildRow(model sqlc.ListVisibleDeviceChildrenRow) DeviceRelation {
	return DeviceRelation{
		ID:                     model.ID,
		ParentDeviceID:         model.ParentDeviceID,
		ChildDeviceID:          model.ChildDeviceID,
		RelationType:           model.RelationType,
		DataSourceID:           model.DataSourceID,
		ExternalParentDeviceID: model.ExternalParentDeviceID,
		ExternalChildDeviceID:  model.ExternalChildDeviceID,
		Status:                 model.Status,
		SyncedAt:               pgTime(model.SyncedAt),
		CreatedAt:              pgTime(model.CreatedAt),
		UpdatedAt:              pgTime(model.UpdatedAt),
	}
}

func relationFromUpsertRow(model sqlc.UpsertDeviceRelationRow) DeviceRelation {
	return DeviceRelation{
		ID:                     model.ID,
		ParentDeviceID:         model.ParentDeviceID,
		ChildDeviceID:          model.ChildDeviceID,
		RelationType:           model.RelationType,
		DataSourceID:           model.DataSourceID,
		ExternalParentDeviceID: model.ExternalParentDeviceID,
		ExternalChildDeviceID:  model.ExternalChildDeviceID,
		Status:                 model.Status,
		SyncedAt:               pgTime(model.SyncedAt),
		CreatedAt:              pgTime(model.CreatedAt),
		UpdatedAt:              pgTime(model.UpdatedAt),
	}
}

func relationFromSQL(model sqlc.DeviceRelation) DeviceRelation {
	return DeviceRelation{
		ID:                     model.ID,
		ParentDeviceID:         model.ParentDeviceID,
		ChildDeviceID:          model.ChildDeviceID,
		RelationType:           model.RelationType,
		DataSourceID:           model.DataSourceID,
		ExternalParentDeviceID: model.ExternalParentDeviceID,
		ExternalChildDeviceID:  model.ExternalChildDeviceID,
		Status:                 model.Status,
		SyncedAt:               pgTime(model.SyncedAt),
		CreatedAt:              pgTime(model.CreatedAt),
		UpdatedAt:              pgTime(model.UpdatedAt),
	}
}

func uuidPtr(value uuid.UUID) *uuid.UUID {
	return &value
}

func nullableTrimmedString(value string) *string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}

func pgTimePtr(value pgtype.Timestamptz) *time.Time {
	if !value.Valid {
		return nil
	}
	return &value.Time
}

func pgTime(value pgtype.Timestamptz) time.Time {
	if !value.Valid {
		return time.Time{}
	}
	return value.Time
}

func mapWriteError(err error, message string) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505":
			return apperr.Wrap(apperr.KindConflict, "resource already exists", err)
		case "23503", "23514":
			return apperr.Wrap(apperr.KindInvalidArgument, message, err)
		}
	}
	return apperr.Wrap(apperr.KindInternal, message, err)
}

func mapNotFoundOrInternal(err error, message string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.New(apperr.KindNotFound, message)
	}
	return apperr.Wrap(apperr.KindInternal, message, err)
}
