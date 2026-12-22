package openapiaccess

import (
	"github.com/gin-gonic/gin"
	"gopkg.in/yaml.v3"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCustomerSpecIsStandaloneAndRestricted(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("GET", "/api/v1/open/openapi.yaml", nil)
	(&Handler{}).Spec(c)
	var spec struct {
		Paths      map[string]map[string]any
		Components map[string]map[string]any
	}
	if w.Code != 200 || yaml.Unmarshal(w.Body.Bytes(), &spec) != nil {
		t.Fatalf("customer spec unavailable: %d", w.Code)
	}
	if len(spec.Paths) != 16 || !strings.Contains(w.Body.String(), "next_cursor") {
		t.Fatalf("wrong paths (%d)", len(spec.Paths))
	}
	for path, ops := range spec.Paths {
		if !strings.HasPrefix(path, "/api/v1/open/") || len(ops) != 1 || ops["get"] == nil {
			t.Fatal(path)
		}
	}
	for _, forbidden := range []string{"/admin/", "/auth/", "AdminLogin", "X-User-ID", "127.0.0.1", "adapter_config_json", "secret_ref"} {
		if strings.Contains(w.Body.String(), forbidden) {
			t.Fatal(forbidden)
		}
	}
}
