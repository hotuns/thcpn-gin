package openapiaccess

import (
	"github.com/google/uuid"
	"testing"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/billing"
	"thcpn-gin/internal/testdb"
)

func TestStandaloneAPIEntitlement(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	org, owner, admin := uuid.New(), uuid.New(), testdb.Admin(t, db)
	must := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	must("INSERT INTO users(id,name,email) VALUES($1,'Owner','api@example.test')", owner)
	must("INSERT INTO workspaces(id,type,name,owner_user_id) VALUES($1,'personal','Test',$2)", org, owner)
	s := NewService(db, billing.NewService(db, billing.Policy{}))
	if _, err := s.Create(ctx, org, owner, "test", nil); apperr.KindOf(err) != apperr.KindPermissionDenied {
		t.Fatal(err)
	}
	must(`INSERT INTO workspace_entitlement_grants(workspace_id,kind,feature,value,reason,actor_admin_id)
 SELECT $1,'override',feature,1,'test grant',$2 FROM unnest(ARRAY['api_read','api_keys','api_per_minute']) feature`, org, admin)
	key, err := s.Create(ctx, org, owner, "test", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Create(ctx, org, owner, "second", nil); apperr.KindOf(err) != apperr.KindConflict {
		t.Fatal(err)
	}
	if _, err = s.Authenticate(ctx, key.Secret); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Authenticate(ctx, key.Secret); apperr.KindOf(err) != apperr.KindRateLimited {
		t.Fatal(err)
	}
	must("UPDATE workspace_entitlement_grants SET revoked_at=now() WHERE workspace_id=$1 AND feature='api_read'", org)
	if _, err = s.Authenticate(ctx, key.Secret); apperr.KindOf(err) != apperr.KindPermissionDenied {
		t.Fatal(err)
	}
}
