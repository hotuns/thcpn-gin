package export

import (
	"archive/zip"
	"bytes"
	"io"
	"testing"
)

func TestCSVDownloadEncoding(t *testing.T) {
	const body = "设备,节点\n网关,一号\n"
	const want = "\xef\xbb\xbf" + body
	var direct, buf bytes.Buffer
	if err := writeExportBytes(&direct, "csv", []byte(body)); err != nil || direct.String() != want {
		t.Fatalf("direct: %q, %v", direct.String(), err)
	}
	zw := zip.NewWriter(&buf)
	for name, data := range map[string]string{"数据.csv": body, "marked.csv": want, "README.txt": body, "data.xlsx": "PK"} {
		if err := writeBytesFile(zw, name, []byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	w, err := createCSVEntry(zw, "raw-samples.csv")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.WriteString(w, body); err != nil {
		t.Fatal(err)
	}
	if err = zw.Close(); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for name, expected := range map[string]string{"数据.csv": want, "marked.csv": want, "raw-samples.csv": want, "README.txt": body, "data.xlsx": "PK"} {
		if got := readZipFile(t, zr, name); got != expected {
			t.Errorf("%s: %q", name, got)
		}
	}
}
