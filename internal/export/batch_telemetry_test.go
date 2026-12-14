package export

import (
	"archive/zip"
	"bytes"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"thcpn-gin/internal/config"
	platform "thcpn-gin/internal/datasource/platform"
	"thcpn-gin/internal/testdb"
)

func TestBatchComputedTelemetryArchive(t *testing.T) {
	db := testdb.Open(t, 0)
	ctx := t.Context()
	admin := testdb.Admin(t, db)
	device, source := uuid.New(), uuid.New()
	must := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	must(`INSERT INTO devices(id,name,device_type) VALUES($1,'测试站','standalone')`, device)
	must(`INSERT INTO data_sources(id,name,type,source_family,dsn_secret_ref,created_by) VALUES($1,'test source','mysql','thcpn','env:NOT_USED',$2)`, source, admin)
	add := func(code, name, formula string) uuid.UUID {
		id := uuid.New()
		must(`INSERT INTO data_streams(id,device_id,code,name,type,created_by,created_by_type) VALUES($1,$2,$3,$4,'telemetry',$5,'system_admin')`, id, device, code, name, admin)
		if formula != "" {
			must(`INSERT INTO computed_data_streams(data_stream_id,formula,created_by,updated_by) VALUES($1,$2,$3,$3)`, id, formula, admin)
		}
		return id
	}
	add("xj", "胸径", "stream.diams + meta.y")
	diams := add("diams", "径向生长", "")
	must(`INSERT INTO data_stream_bindings(data_stream_id,data_source_id,payload_type,adapter_code,created_by,created_by_type) VALUES($1,$2,'json','thcpn_legacy_mysql',$3,'system_admin')`, diams, source, admin)
	must(`INSERT INTO device_metadata(device_id,key,name,value_type,value_json,created_by,updated_by) VALUES($1,'y','基准','number','2',$2,$2)`, device, admin)
	start := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	cfg := batchExportConfig{DeviceIDs: []string{device.String()}, StartTime: start, EndTime: start.Add(exportQueryWindow + time.Hour), IncludeData: true}
	job := Job{RequestedByAdmin: &admin, ResourceID: device, ExportType: "standard_station_zip"}
	calls := 0
	rt := segmentedRuntime{telemetry: func(q platform.TelemetryQuery) (platform.TelemetryResult, error) {
		calls++
		if q.Binding.DataStreamID != diams || q.End.Sub(q.Start) > exportQueryWindow || q.Adaptive {
			t.Fatal("wrong segmented query")
		}
		if q.Limit < 2 {
			return platform.TelemetryResult{Sampled: true}, nil
		}
		return platform.TelemetryResult{Complete: true, Points: []platform.TelemetryPoint{{Timestamp: q.Start, Value: 1.125}, {Timestamp: q.End, Value: 1.125}}}, nil
	}}
	p := NewProcessor(db, nil, rt, nil, config.ExportConfig{MaxRows: 1}, nil)
	render := func() (string, string) {
		var buf bytes.Buffer
		if err := p.renderDeviceBatchZIP(ctx, job, cfg, &buf); err != nil {
			t.Fatal(err)
		}
		zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
		if err != nil {
			t.Fatal(err)
		}
		return readZipFile(t, zr, "data.csv"), readZipFile(t, zr, "generation-report.csv")
	}
	data, report := render()
	if calls != 4 || strings.Count(data, "3.125") != 3 || !strings.Contains(data, "胸径") || strings.Contains(report, "missing") {
		t.Fatalf("calls=%d data=%s report=%s", calls, data, report)
	}
	add("bad", "无绑定", "")
	add("invalid", "错误公式", "stream.diams +")
	must(`DELETE FROM device_metadata WHERE device_id=$1`, device)
	data, report = render()
	if !strings.Contains(data, "1.125") || strings.Contains(data, "胸径") || !strings.Contains(report, "胸径 [xj]") || !strings.Contains(report, "缺少数值型设备元数据 y") || !strings.Contains(report, "未配置有效的数据源绑定") || !strings.Contains(report, "计算公式无效") {
		t.Fatalf("data=%s report=%s", data, report)
	}
	must(`DELETE FROM data_stream_bindings WHERE data_stream_id=$1`, diams)
	err := p.renderDeviceBatchZIP(ctx, job, cfg, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "未配置有效的数据源绑定") || !strings.Contains(err.Error(), "[") {
		t.Fatalf("all failed: %v", err)
	}
	if strings.Contains(safeReadReason(errors.New("mysql://password@host")), "password") {
		t.Fatal("leaked driver error")
	}
}
