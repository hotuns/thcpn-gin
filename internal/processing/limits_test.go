package processing

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/testdb"
)

func TestTaskNameLimitBeforeDatabaseWrite(t *testing.T) {
	// PostgreSQL stores task names in varchar(128); reject earlier with a public error.
	_, err := (&Service{}).CreateTask(context.Background(), CreateInput{Name: strings.Repeat("中", 129)})
	details := apperr.DetailsOf(err)
	if apperr.KindOf(err) != apperr.KindInvalidArgument || details["field"] != "processing_name" || details["maximum"] != int64(128) || details["actual"] != int64(129) {
		t.Fatalf("wrong name limit: %v %v", err, details)
	}
}

func TestValidateTargetAndInputAllowsGatewayChildNode(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	user, ws, source, gateway, child, stream := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	must := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	must(`INSERT INTO users(id,name,email) VALUES($1,'U',$2)`, user, user.String()+"@test.local")
	must(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','WS',$2)`, ws, user)
	must(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'THCPN','mysql','thcpn','env:UNUSED',$2)`, source, admin)
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'GW','gateway'),($2,'ChildNode','gateway_node')`, gateway, child)
	must(`INSERT INTO device_assignments(device_id,workspace_id) VALUES($1,$2)`, gateway, ws)
	must(`INSERT INTO device_relations(parent_device_id,child_device_id,relation_type,data_source_id,external_parent_device_id,external_child_device_id) VALUES($1,$2,'gateway_node',$3,1,2)`, gateway, child, source)
	must(`INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,'img','冠层图像','image',$3,'system_admin')`, stream, child, admin)

	svc := NewService(db, nil, nil)
	if err := svc.validateTarget(ctx, ws, "device", child); err != nil {
		t.Fatalf("expected gateway_node target to be allowed via parent gateway assignment: %v", err)
	}
	if err := svc.validateInputCapabilities(ctx, CreateInput{WorkspaceID: ws, Inputs: []TaskInput{{SlotCode: "image", SourceType: "data_stream", SourceID: &stream}}}, []byte("{}"), false); err != nil {
		t.Fatalf("expected gateway_node stream input to be allowed via parent gateway assignment: %v", err)
	}
}
