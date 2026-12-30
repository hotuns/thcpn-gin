package workspace

import (
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/auth"
)

func TestNormalizeGovernancePage(t *testing.T) {
	page, pageSize := normalizePage(0, 0)
	if page != 1 || pageSize != 20 {
		t.Fatalf("normalizePage(0, 0) = %d, %d", page, pageSize)
	}
	page, pageSize = normalizePage(3, 500)
	if page != 3 || pageSize != 100 {
		t.Fatalf("normalizePage(3, 500) = %d, %d", page, pageSize)
	}
}

func TestRequireAdminReason(t *testing.T) {
	const valid = "开通科研 API「试用版」\n含引号 \"、反斜杠 \\、& 和 🌳"
	body := func(reason string) string {
		b, err := json.Marshal(map[string]string{"reason": reason, "status": "active"})
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	tests := []struct {
		name, payload, legacy, want string
	}{
		{"Chinese and punctuation", body("  " + valid + "  "), "", valid},
		{"JSON wins", body(valid), "legacy reason", valid},
		{"minimum length", body("树木观测站"), "", "树木观测站"},
		{"maximum length", body(strings.Repeat("树", 300)), "", strings.Repeat("树", 300)},
		{"legacy body", `{"status":"active"}`, "legacy reason", "legacy reason"},
		{"legacy delete", "", "legacy reason", "legacy reason"},
		{"missing", `{}`, "", ""},
		{"short", body("  仅四个字 "), "", ""},
		{"empty cannot fall back", body("   "), "legacy reason", ""},
		{"null cannot fall back", `{"reason":null}`, "legacy reason", ""},
		{"invalid type", `{"reason":12345}`, "", ""},
		{"invalid JSON", `{"reason":"修改组织权限"`, "legacy reason", ""},
		{"extra JSON", body(valid) + "{}", "", ""},
		{"too long", body(strings.Repeat("测", 301)), "", ""},
		{"NUL", body("不能保存的\x00原因"), "", ""},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest("PATCH", "/", strings.NewReader(test.payload))
			if test.legacy != "" {
				c.Request.Header.Set("X-Admin-Reason", test.legacy)
			}
			auth.SetActorContext(c, auth.Actor{UserID: uuid.New(), IsSystemAdmin: true})
			NewHandler(nil).RequireAdminReason()(c)
			if test.want == "" {
				if !c.IsAborted() || recorder.Code != 400 {
					t.Fatalf("invalid input accepted: %d", recorder.Code)
				}
				return
			}
			if c.IsAborted() || c.GetString("admin_operation_reason") != test.want {
				t.Fatalf("reason = %q, want %q", c.GetString("admin_operation_reason"), test.want)
			}
			if got, err := io.ReadAll(c.Request.Body); err != nil || string(got) != test.payload {
				t.Fatal("reason middleware changed the handler body")
			}
		})
	}
}

func TestAdminStatusRejectsUnknownValueBeforeDatabase(t *testing.T) {
	service := &Service{}
	_, err := service.AdminUpdateStatus(context.Background(), uuid.New(), "archived")
	if apperr.KindOf(err) != apperr.KindInvalidArgument {
		t.Fatalf("expected invalid argument, got %v", err)
	}
}
