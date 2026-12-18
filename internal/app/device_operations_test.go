package app

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/device"
	"thcpn-gin/internal/deviceprofile"
	"thcpn-gin/internal/testdb"
)

func TestDeviceOperationsPreserveObservationAndHistory(t *testing.T) {
	db := testdb.Open(t, 76)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	id, retired, user, workspace := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	must := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	check := func(q string, args ...any) {
		t.Helper()
		var ok bool
		if err := db.QueryRow(ctx, q, args...).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s: got %v %v", q, ok, err)
		}
	}
	must(`INSERT INTO devices(id,name,device_type,lifecycle_status,status) VALUES($1,'Station','gateway','online','active'),($2,'Old','standalone','online','retired')`, id, retired)
	must(`INSERT INTO users(id,name,email) VALUES($1,'Owner','owner@test.example')`, user)
	must(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Example',$2)`, workspace, user)
	must(`INSERT INTO device_assignments(device_id,workspace_id) VALUES($1,$2)`, id, workspace)
	must(`INSERT INTO device_installation_records(device_id,installed_on,installer_id,organization) VALUES($1,'2023-10-02',$2,'Org')`, id, admin)
	must(`INSERT INTO device_lifecycle_events(device_id,to_status,note) VALUES($1,'online','original')`, id)
	must(`INSERT INTO device_observation_starts(device_id,node_index,starts_at,updated_by) VALUES($1,0,'2023-10-04 03:00:00+08',$2),($1,100,'2023-10-05 06:00:01+08',$2)`, id, admin)
	must(`INSERT INTO device_observation_start_events(device_id,node_index,starts_at,actor_id) SELECT device_id,node_index,starts_at,updated_by FROM device_observation_starts`)
	must(`INSERT INTO device_inspection_events(device_id,event_key,kind,metric,detail,started_at,last_seen_at,acknowledged_by,acknowledged_at,note) VALUES($1,'late:0','late','x','x',now(),now(),$2,now(),'ack')`, id, admin)
	must(`INSERT INTO device_maintenance_records(id,device_id,maintained_at,content,recorded_by,recorder_name,image_keys) VALUES(gen_random_uuid(),$1,now(),'visit',$2,'original','{image}')`, id, admin)
	history := func() {
		t.Helper()
		check(`SELECT count(*)=2 AND bool_and(starts_at=CASE node_index WHEN 0 THEN '2023-10-04 03:00:00+08'::timestamptz WHEN 100 THEN '2023-10-05 06:00:01+08'::timestamptz END AND updated_by=$2) FROM device_observation_starts WHERE device_id=$1`, id, admin)
		check(`SELECT count(*)=2 FROM device_observation_start_events WHERE device_id=$1 AND actor_id=$2`, id, admin)
		check(`SELECT content='visit' AND image_keys[1]='image' FROM device_maintenance_records WHERE device_id=$1`, id)
		check(`SELECT note='ack' AND acknowledged_by=$2 FROM device_inspection_events WHERE device_id=$1`, id, admin)
		check(`SELECT count(*)=1 FROM device_lifecycle_events WHERE device_id=$1 AND note='original'`, id)
	}
	for i := 0; i < 2; i++ {
		testdb.ApplyRange(t, db, 76, 77)
		history()
		check(`SELECT status='disabled' AND lifecycle_status='retired' FROM devices WHERE id=$1`, retired)
		check(`SELECT handling='working' AND owner_id=$2 FROM device_inspection_events WHERE device_id=$1`, id, admin)
		if i == 0 {
			testdb.Apply(t, db, "../../migrations/000077_device_operations.down.sql")
			history()
			check(`SELECT status='retired' AND lifecycle_status='online' FROM devices WHERE id=$1`, retired)
		}
	}
	svc := device.NewService(db)
	change := func(stage string, stock bool) error {
		_, err := svc.UpdateLifecycle(ctx, device.UpdateLifecycleInput{Administrator: true, ActorUserID: admin, DeviceID: id, LifecycleStatus: stage, Note: "test change", ReturnToStock: stock})
		return err
	}
	if err := change("inbound", false); err == nil {
		t.Fatal("bypassed return confirmation")
	}
	if err := change("inbound", true); err != nil {
		t.Fatal(err)
	}
	fresh := uuid.New()
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'New','gateway')`, fresh)
	autoAssignUnassignedDevices(ctx, db, workspace)
	check(`SELECT count(*)=1 AND bool_and(device_id=$1) FROM device_assignments WHERE status='active'`, fresh)
	otherUser, otherWorkspace := uuid.New(), uuid.New()
	must(`INSERT INTO users(id,name,email) VALUES($1,'Other owner','other@test.example')`, otherUser)
	must(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Other',$2)`, otherWorkspace, otherUser)
	if _, err := svc.Assign(ctx, device.AssignInput{DeviceID: id, ActorUserID: admin, TargetWorkspaceID: otherWorkspace}); err == nil {
		t.Fatal("returned asset leaked to another organization")
	}
	check(`SELECT dossier->>'organization'='Org' AND dossier->>'installed_on'='2023-10-02' AND workspace_id=$2 FROM device_returns WHERE device_id=$1`, id, workspace)
	check(`SELECT status='removed' AND unassigned_at IS NOT NULL FROM device_assignments WHERE device_id=$1`, id)
	date := "2025-03-01"
	newTime := time.Now()
	if _, err := deviceprofile.NewService(db, nil, nil).SaveInstallation(ctx, id, admin, deviceprofile.InstallationInput{Complete: true, InstalledOn: &date, ObservationStartAt: &newTime}); err != nil {
		t.Fatal(err)
	}
	history()
	toggle := func(status, reason string) error {
		_, err := svc.AdminUpdate(ctx, device.AdminUpdateInput{DeviceID: id, Actor: admin, Status: &status, StatusReason: reason})
		return err
	}
	if toggle("disabled", "") == nil {
		t.Fatal("missing disable reason")
	}
	if err := toggle("disabled", "service"); err != nil {
		t.Fatal(err)
	}
	if err := toggle("active", ""); err != nil {
		t.Fatal(err)
	}
	if err := change("retired", false); err != nil {
		t.Fatal(err)
	}
	check(`SELECT status='disabled' AND lifecycle_status='retired' FROM devices WHERE id=$1`, id)
	if toggle("active", "") == nil || change("online", false) == nil {
		t.Fatal("reactivated retired device")
	}
	history()
}
