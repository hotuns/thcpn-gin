package deviceclaim

import (
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/testdb"
)

func TestFirstSelfInstallClaimOnlyFillsMissingCutoff(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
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
	user, ws := uuid.New(), uuid.New()
	must(`INSERT INTO users(id,name,email) VALUES($1,'owner','first@claim.test')`, user)
	must(`INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','w',$2)`, ws, user)
	svc := NewService(db, "test")
	for _, mode := range []string{"self", "existing", "vendor", "rebind"} {
		id := uuid.New()
		must(`INSERT INTO devices(id,name,device_type,lifecycle_status) VALUES($1,'Test','gateway','inbound')`, id)
		if mode != "vendor" {
			must(`INSERT INTO device_installation_records(device_id,installation_mode) VALUES($1,'self')`, id)
		}
		if mode == "existing" {
			must(`INSERT INTO device_observation_starts(device_id,starts_at,updated_by) VALUES($1,'2023-01-01Z',$2)`, id, admin)
		}
		if mode == "rebind" {
			must(`INSERT INTO device_assignments(device_id,workspace_id,status,unassigned_at) VALUES($1,$2,'removed',now())`, id, ws)
		}
		must(`INSERT INTO device_observation_starts(device_id,node_index,starts_at,updated_by) VALUES($1,3,'2023-03-01Z',$2)`, id, admin)
		credential, err := svc.GetAdminCredential(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		_, err = svc.Claim(ctx, ClaimInput{ResolveInput: ResolveInput{ClaimSlug: credential.ClaimSlug}, WorkspaceID: ws, UserID: user, IdempotencyKey: id.String()})
		if err != nil {
			t.Fatal(err)
		}
		check(`SELECT starts_at='2023-03-01Z' AND updated_by=$2 FROM device_observation_starts WHERE device_id=$1 AND node_index=3`, id, admin)
		if mode == "vendor" || mode == "rebind" {
			check(`SELECT lifecycle_status='inbound' AND NOT EXISTS(SELECT FROM device_observation_starts WHERE device_id=$1 AND node_index=0) FROM devices WHERE id=$1`, id)
			continue
		}
		check(`SELECT lifecycle_status='online' AND installed_on IS NULL AND installer_id IS NULL FROM devices d JOIN device_installation_records r ON d.id=r.device_id WHERE d.id=$1`, id)
		if mode == "existing" {
			check(`SELECT starts_at='2023-01-01Z' AND updated_by=$2 FROM device_observation_starts WHERE device_id=$1 AND node_index=0`, id, admin)
		} else {
			check(`SELECT s.starts_at=a.assigned_at AND e.starts_at=a.assigned_at AND e.claim_user_id=$2 FROM device_observation_starts s JOIN device_observation_start_events e USING(device_id,node_index) JOIN device_assignments a USING(device_id) WHERE s.device_id=$1 AND s.node_index=0`, id, user)
		}
		must(`UPDATE device_assignments SET status='removed' WHERE device_id=$1`, id)
		must(`UPDATE devices SET status='disabled' WHERE id=$1`, id)
		if _, err := svc.Resolve(ctx, ResolveInput{ClaimSlug: credential.ClaimSlug}); err == nil {
			t.Fatal("disabled device still claimable")
		}
	}
}
