package datasource

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"thcpn-gin/internal/testdb"
	"thcpn-gin/internal/tibiot"
)

type simStub struct{ card string }

func (s *simStub) Ready() bool { return true }
func (s *simStub) Query(_ context.Context, card, view, date string) (tibiot.Result, error) {
	s.card = card
	return tibiot.Result{Current: "0MB"}, nil
}

func assertSIMLookup(t *testing.T, h *Handler, id uuid.UUID, expected, source string) {
	t.Helper()
	stub := &simStub{}
	h.sim = stub
	r := gin.New()
	r.GET("/devices/:device_id/sim-usage", h.AdminSIMUsage)
	call := func(query string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/devices/"+id.String()+"/sim-usage?"+query, nil))
		return w
	}
	today := time.Now().In(tibiot.Beijing)
	for _, q := range []string{"view=activate", "view=day", "view=day&date=" + today.Format(time.DateOnly), "view=day&date=" + today.AddDate(0, 0, -31).Format(time.DateOnly)} {
		if w := call(q); w.Code != 400 || stub.card != "" {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	for _, q := range []string{"iccid=00000000000000000000", "view=day&date=" + today.AddDate(0, 0, -30).Format(time.DateOnly)} {
		stub.card = ""
		if w := call(q); w.Code != 200 || stub.card != expected || !strings.Contains(w.Body.String(), `"source":"`+source+`"`) {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}

func TestManualSIMLookup(t *testing.T) {
	db := testdb.Open(t, 0)
	id := uuid.New()
	const card = "898604B9122380048027"
	if _, err := db.Exec(t.Context(), "INSERT INTO devices(id,name,device_type,iccid) VALUES($1,'station','standalone',$2)", id, card); err != nil {
		t.Fatal(err)
	}
	assertSIMLookup(t, NewHandler(NewService(db), nil), id, card, "manual")
}
