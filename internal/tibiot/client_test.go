package tibiot

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestReadOnlyQueries(t *testing.T) {
	if sign(PasswordDigest("123456"), "20160315120530") != "ea8b8077f748b2357ce635b9f49b7abe" {
		t.Fatal("signature does not match provider example")
	}
	c := New(func(context.Context) (string, string, error) { return "example", PasswordDigest("secret"), nil })
	responses := map[string]string{
		"queryCardInfo":      `{"status":0,"data":{"cardType":"2","totalFlow":"100MB","cardFlow":"0MB","imei":"never expose"}}`,
		"simDataMargin":      `{"status":0,"data":"33.87MB"}`,
		"queryCardMonthData": `{"status":0,"data":[{"years":"2026-10","cardFlow":"3MB"}]}`,
		"newIotData":         `{"status":0,"data":{"syncStatus":"2","cardFlow":"0MB"}}`,
	}
	card := "001234B1234567890123"
	c.http.Transport = transport(func(r *http.Request) (*http.Response, error) {
		method := strings.TrimPrefix(r.URL.String(), "https://api.tibiot.com/api/v1/card/")
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		at, err := time.ParseInLocation("20060102150405", body["tKey"], Beijing)
		if err != nil || time.Since(at) > time.Minute || r.Method != "POST" || body["iccid"] != card || body["flowUnit"] != "MB" || body["userName"] != "example" || body["passWord"] != sign(PasswordDigest("secret"), body["tKey"]) || responses[method] == "" {
			t.Fatal("unexpected provider request", method)
		}
		if method == "newIotData" && body["queryTime"] != "2026-11-01" {
			t.Fatal("wrong date")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(responses[method]))}, nil
	})
	query := func(view string) Result {
		t.Helper()
		r, err := c.Query(t.Context(), card, view, "2026-11-01")
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	r := query("overview")
	b, _ := json.Marshal(r)
	if r.Card.Used != "0MB" || r.Current != "33.87MB" || strings.Contains(string(b), "never expose") {
		t.Fatal(string(b))
	}
	responses["simDataMargin"] = `{"status":10049,"message":"secret"}`
	if r = query("overview"); r.Warning == "" || strings.Contains(r.Warning, "secret") || r.Card == nil {
		t.Fatal(r)
	}
	if r = query("history"); len(r.History) != 1 || r.History[0].Month != "2026-10" {
		t.Fatal(r)
	}
	if r = query("day"); r.Day.SyncStatus != "2" || r.Day.Flow != "0MB" {
		t.Fatal(r)
	}
	responses["newIotData"] = `{"status":0,"data":null}`
	if query("day").Day != nil {
		t.Fatal("unsettled data")
	}
	for _, raw := range []string{`{}`, `{"status":10035,"message":"secret"}`, `{"status":0,"data":null}`} {
		responses["queryCardInfo"] = raw
		if _, err := c.Query(t.Context(), card, "overview", ""); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatal(err)
		}
	}
}
func TestRateWindow(t *testing.T) {
	c := New(nil)
	now := time.Now()
	for range 100 {
		if !c.allow(now) {
			t.Fatal("premature limit")
		}
	}
	if c.allow(now.Add(59*time.Second)) || !c.allow(now.Add(time.Minute)) {
		t.Fatal("invalid window")
	}
}
