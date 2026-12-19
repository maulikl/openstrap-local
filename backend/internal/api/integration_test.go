package api_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/api"
	"openstrap-local/internal/ingest"
	"openstrap-local/internal/store"

	_ "modernc.org/sqlite"
)

// TestRealSnapshotIntegration ingests the real 45.6 MB export mounted
// read-only in Docker and exercises every read endpoint. It is skipped unless
// OPENSTRAP_TEST_DB points at the snapshot.
func TestRealSnapshotIntegration(t *testing.T) {
	dbPath := os.Getenv("OPENSTRAP_TEST_DB")
	if dbPath == "" {
		t.Skip("set OPENSTRAP_TEST_DB to run the real snapshot integration test")
	}
	ctx := context.Background()
	dataDir := t.TempDir()
	st, err := store.Open(filepath.Join(dataDir, "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	var journalMode string
	if err := st.DB().QueryRow("PRAGMA journal_mode").Scan(&journalMode); err != nil || journalMode != "wal" {
		t.Fatalf("meta.sqlite journal_mode = %q (%v)", journalMode, err)
	}
	eng, err := analytics.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer eng.Close()
	ing := ingest.New(dataDir, st, eng)
	run, err := ing.IngestFile(ctx, dbPath, filepath.Base(dbPath), false)
	if err != nil {
		t.Fatalf("ingest: %v", err)
	}
	if run.Status != "done" || run.Duplicate {
		t.Fatalf("run = %+v", run)
	}
	if run.Stats.OneHzRows != 135910 || run.Stats.RRRows != 78123 {
		t.Fatalf("upload stats = %+v", run.Stats)
	}

	counts, err := st.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if counts.Days != 292 || counts.ImportedDays != 290 || counts.NativeDays != 2 {
		t.Fatalf("day counts = %+v", counts)
	}
	if counts.Sessions != 254 {
		t.Fatalf("session count = %d", counts.Sessions)
	}
	onehz, rr, minTs, maxTs, hasRaw, err := eng.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !hasRaw || onehz != 135910 || rr != 78123 {
		t.Fatalf("raw counts onehz=%d rr=%d hasRaw=%v", onehz, rr, hasRaw)
	}
	if minTs != 1796698037000 || maxTs != 1796836003000 {
		t.Fatalf("raw range = %d..%d", minTs, maxTs)
	}
	if ranges, err := eng.RawRanges(ctx, st); err != nil {
		if r, e := eng.Query(ctx, "SELECT utc_day, typeof(utc_day) AS t FROM onehz LIMIT 1", 10); e == nil {
			t.Logf("onehz utc_day debug: %v", r.Rows)
		}
		if r, e := eng.Query(ctx, "DESCRIBE SELECT * FROM onehz", 100); e == nil {
			t.Logf("onehz describe: %v", r.Rows)
		}
		t.Fatalf("RawRanges: %v", err)
	} else if !ranges.HasRaw || len(ranges.AvailableDays) == 0 || len(ranges.Devices) == 0 {
		t.Fatalf("RawRanges = %+v", ranges)
	}

	webDir := filepath.Join(dataDir, "web")
	if err := os.MkdirAll(webDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte("<html><body>SPA-MARKER</body></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := api.New(st, eng, ing, ingest.NewWatcher(ing, time.Hour), dataDir, webDir, "test")
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	get := func(path string) map[string]any {
		t.Helper()
		resp, err := http.Get(ts.URL + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != 200 {
			t.Fatalf("GET %s status %d: %s", path, resp.StatusCode, body)
		}
		var out map[string]any
		if err := json.Unmarshal(body, &out); err != nil {
			t.Fatalf("GET %s decode: %v\n%s", path, err, body)
		}
		return out
	}
	post := func(path, body string) map[string]any {
		t.Helper()
		resp, err := http.Post(ts.URL+path, "application/json", bytes.NewReader([]byte(body)))
		if err != nil {
			t.Fatalf("POST %s: %v", path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != 200 {
			t.Fatalf("POST %s status %d: %s", path, resp.StatusCode, raw)
		}
		var out map[string]any
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("POST %s decode: %v\n%s", path, err, raw)
		}
		return out
	}
	put := func(path, body string) map[string]any {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPut, ts.URL+path, bytes.NewReader([]byte(body)))
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("PUT %s: %v", path, err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != 200 {
			t.Fatalf("PUT %s status %d: %s", path, resp.StatusCode, raw)
		}
		var out map[string]any
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("PUT %s decode: %v\n%s", path, err, raw)
		}
		return out
	}

	health := get("/api/v1/health")
	if health["ok"] != true || health["hasData"] != true || health["duckdbReady"] != true {
		t.Fatalf("health = %#v", health)
	}
	spaResp, err := http.Get(ts.URL + "/dashboard")
	if err != nil {
		t.Fatal(err)
	}
	spaBody, _ := io.ReadAll(spaResp.Body)
	spaResp.Body.Close()
	if spaResp.StatusCode != 200 || !strings.Contains(string(spaBody), "SPA-MARKER") {
		t.Fatalf("SPA fallback status=%d body=%q", spaResp.StatusCode, string(spaBody))
	}

	status := get("/api/v1/status")
	c := status["counts"].(map[string]any)
	if int(c["days"].(float64)) != 292 || int(c["sessions"].(float64)) != 254 || int(c["oneHzRows"].(float64)) != 135910 {
		t.Fatalf("status counts = %#v", c)
	}

	overview := get("/api/v1/overview")
	if overview["hasData"] != true {
		t.Fatalf("overview = %#v", overview)
	}
	latest := overview["latestDay"].(map[string]any)
	if latest["date"].(string) != "2026-12-09" {
		t.Fatalf("latestDay = %#v", latest)
	}
	if n := len(overview["recentDays"].([]any)); n != 30 {
		t.Fatalf("recentDays len = %d", n)
	}
	if n := len(overview["topInsights"].([]any)); n == 0 {
		t.Fatal("expected top insights")
	}
	metrics := latest["metrics"].(map[string]any)
	if _, ok := metrics["readiness"]; !ok {
		t.Fatalf("latest metrics = %#v", metrics)
	}
	t.Logf("latest day: %s source=%s family=%s metrics=%v", latest["date"], latest["source"], latest["deviceFamily"], metrics)

	trends := get("/api/v1/trends?from=2026-02-19&to=2026-12-09&metrics=readiness,rmssd,rhr,strain")
	if n := len(trends["days"].([]any)); n != 292 {
		t.Fatalf("trends days = %d", n)
	}
	summary := trends["summary"].(map[string]any)
	readiness := summary["readiness"].(map[string]any)
	if int(readiness["count"].(float64)) < 200 {
		t.Fatalf("readiness summary = %#v", readiness)
	}
	if n := len(trends["seams"].([]any)); n == 0 {
		t.Fatal("expected at least one provenance seam")
	}

	series := get(fmt.Sprintf("/api/v1/raw/series?from=%d&to=%d&px=2000&fields=hr,skin_temp_c", minTs, maxTs))
	if series["mode"] != "bucketed" || int(series["totalRows"].(float64)) != 135910 {
		t.Fatalf("raw series = %#v", series)
	}
	stats := series["stats"].(map[string]any)
	hrStats := stats["hr"].(map[string]any)
	if int(hrStats["nonNullCount"].(float64)) != 135858 {
		t.Fatalf("hr stats = %#v", hrStats)
	}
	if len(series["buckets"].(map[string]any)) != 2 {
		t.Fatalf("buckets = %#v", series["buckets"])
	}

	rrResp := get(fmt.Sprintf("/api/v1/raw/rr?from=%d&to=%d&px=2000", minTs, maxTs))
	rrStats := rrResp["stats"].(map[string]any)
	if int(rrStats["count"].(float64)) != 78123 {
		t.Fatalf("rr stats = %#v", rrStats)
	}
	if rrResp["mode"] != "bucketed" {
		t.Fatalf("rr mode = %v", rrResp["mode"])
	}

	ranges := get("/api/v1/raw/ranges")
	if ranges["hasRaw"] != true || int(ranges["totalOneHzRows"].(float64)) != 135910 || int(ranges["totalRrRows"].(float64)) != 78123 {
		t.Fatalf("ranges = %#v", ranges)
	}
	if n := len(ranges["availableDays"].([]any)); n == 0 {
		t.Fatal("expected raw days")
	}

	band := get(fmt.Sprintf("/api/v1/raw/band?from=%d&to=%d", minTs, maxTs))
	if len(band["battery"].([]any)) == 0 || len(band["events"].([]any)) == 0 {
		t.Fatalf("band = %#v", band)
	}
	if len(band["eventCounts"].(map[string]any)) == 0 {
		t.Fatalf("band eventCounts = %#v", band["eventCounts"])
	}
	if int(band["rawArchiveSummary"].(map[string]any)["count"].(float64)) == 0 {
		t.Fatalf("band rawArchiveSummary = %#v", band["rawArchiveSummary"])
	}

	day := get("/api/v1/days/2026-12-09")
	if day["hasOneHz"] != true {
		t.Fatalf("day hasOneHz = %#v", day["hasOneHz"])
	}
	if _, ok := day["series"].(map[string]any)["hr_curve"]; !ok {
		t.Fatalf("day series = %#v", day["series"])
	}
	sleep := day["sleep"].(map[string]any)
	if len(sleep["hypnogram"].([]any)) == 0 {
		t.Fatal("expected hypnogram")
	}
	importedDay := get("/api/v1/days/2026-12-05")
	if importedDay["imported"] != true || importedDay["source"] != "whoop_export" {
		t.Fatalf("imported day provenance = %#v", importedDay)
	}
	if _, ok := importedDay["series"].(map[string]any); !ok {
		t.Fatalf("imported day series = %#v", importedDay["series"])
	}
	if len(importedDay["scalars"].(map[string]any)) == 0 {
		t.Fatalf("imported day scalars = %#v", importedDay["scalars"])
	}

	sessions := get("/api/v1/sessions")
	if int(sessions["totalCount"].(float64)) != 254 {
		t.Fatalf("sessions = %#v", sessions["totalCount"])
	}

	det := get("/api/v1/insights/deterministic?window=90")
	if len(det["cards"].([]any)) == 0 {
		t.Fatal("expected insight cards")
	}
	if det["acwr"].(map[string]any)["current"] == nil {
		t.Fatalf("acwr = %#v", det["acwr"])
	}
	if det["sleepArchitecture"].(map[string]any)["avgTstMin"] == nil {
		t.Fatalf("sleep = %#v", det["sleepArchitecture"])
	}
	if det["rawTelemetryInsights"].(map[string]any)["available"] != true {
		t.Fatalf("raw insights = %#v", det["rawTelemetryInsights"])
	}
	rt := det["rawTelemetryInsights"].(map[string]any)
	if rt["sdnnMs"] == nil || rt["pnn50Pct"] == nil || rt["meanRmssdMs"] == nil {
		t.Fatalf("raw RR insights = %#v", rt)
	}
	if len(det["workoutImpacts"].([]any)) == 0 {
		t.Fatal("expected workout impacts")
	}
	t.Logf("acwr current: %v", det["acwr"].(map[string]any)["current"])
	t.Logf("first card: %v", det["cards"].([]any)[0])
	t.Logf("sleep: %v", det["sleepArchitecture"].(map[string]any))
	t.Logf("raw telemetry: %v", det["rawTelemetryInsights"].(map[string]any))

	q := post("/api/v1/sql/query", `{"sql":"SELECT count(*) AS n FROM onehz"}`)
	rows := q["rows"].([]any)
	if len(rows) != 1 || int(rows[0].([]any)[0].(float64)) != 135910 {
		t.Fatalf("sql query = %#v", q)
	}
	if int(q["rowCount"].(float64)) != 1 {
		t.Fatalf("sql rowCount = %#v", q["rowCount"])
	}
	qb := post("/api/v1/sql/query", `{"sql":"SELECT time_bucket(INTERVAL 1 HOUR, to_timestamp(ts_ms/1000.0)) AS hour, count(*) AS n FROM onehz GROUP BY 1 ORDER BY 1"}`)
	if len(qb["rows"].([]any)) == 0 {
		t.Fatalf("time_bucket query = %#v", qb)
	}
	qd := post("/api/v1/sql/query", `{"sql":"DESCRIBE onehz"}`)
	if len(qd["rows"].([]any)) == 0 {
		t.Fatalf("describe = %#v", qd)
	}

	// Rejecting a write is part of the contract.
	bad, _ := http.Post(ts.URL+"/api/v1/sql/query", "application/json", bytes.NewReader([]byte(`{"sql":"DROP TABLE onehz"}`)))
	if bad.StatusCode == 200 {
		t.Fatal("write query should be rejected")
	}
	bad.Body.Close()

	schema := get("/api/v1/sql/schema")
	if len(schema["tables"].([]any)) != 9 || len(schema["presets"].([]any)) != 6 {
		t.Fatalf("schema tables=%d presets=%d", len(schema["tables"].([]any)), len(schema["presets"].([]any)))
	}

	uploads := get("/api/v1/uploads")
	if len(uploads["uploads"].([]any)) != 1 {
		t.Fatalf("uploads = %#v", uploads)
	}

	// AI config is readable and safely reports "not configured".
	aiCfg := get("/api/v1/ai/config")
	if aiCfg["configured"] != false || aiCfg["hasApiKey"] != false {
		t.Fatalf("ai config = %#v", aiCfg)
	}
	if _, leaked := aiCfg["apiKey"]; leaked {
		t.Fatal("ai config leaked an API key")
	}
	putCfg := put("/api/v1/ai/config", `{"provider":"openai_compat","baseUrl":"http://127.0.0.1:1","model":"test-model","apiKey":"secret-key"}`)
	if putCfg["configured"] != true || putCfg["hasApiKey"] != true {
		t.Fatalf("put ai config = %#v", putCfg)
	}
	if _, leaked := putCfg["apiKey"]; leaked {
		t.Fatal("PUT ai config leaked an API key")
	}
	aiCfg2 := get("/api/v1/ai/config")
	if aiCfg2["hasApiKey"] != true || aiCfg2["model"] != "test-model" {
		t.Fatalf("ai config after put = %#v", aiCfg2)
	}
	if _, leaked := aiCfg2["apiKey"]; leaked {
		t.Fatal("GET ai config leaked an API key")
	}
	testResp := post("/api/v1/ai/test", `{}`)
	if testResp["ok"] != false || testResp["error"] == nil {
		t.Fatalf("ai test against closed port = %#v", testResp)
	}
	reports := get("/api/v1/ai/reports")
	if len(reports["reports"].([]any)) != 0 {
		t.Fatalf("ai reports = %#v", reports)
	}

	// CSV export streams a real file.
	exportCSV, err := http.Post(ts.URL+"/api/v1/sql/export?format=csv", "application/json",
		bytes.NewReader([]byte(`{"sql":"SELECT date, readiness FROM daily_metrics ORDER BY date LIMIT 5"}`)))
	if err != nil {
		t.Fatal(err)
	}
	csvBody, _ := io.ReadAll(exportCSV.Body)
	exportCSV.Body.Close()
	if exportCSV.StatusCode != 200 || !strings.Contains(exportCSV.Header.Get("Content-Type"), "text/csv") {
		t.Fatalf("csv export status=%d type=%s", exportCSV.StatusCode, exportCSV.Header.Get("Content-Type"))
	}
	if !strings.HasPrefix(string(csvBody), "date,readiness") || strings.Count(strings.TrimSpace(string(csvBody)), "\n") < 4 {
		t.Fatalf("csv body = %q", string(csvBody))
	}

	// Parquet export writes a real Parquet file.
	exportPQ, err := http.Post(ts.URL+"/api/v1/sql/export?format=parquet", "application/json",
		bytes.NewReader([]byte(`{"sql":"SELECT date, readiness FROM daily_metrics ORDER BY date LIMIT 5"}`)))
	if err != nil {
		t.Fatal(err)
	}
	pqBody, _ := io.ReadAll(exportPQ.Body)
	exportPQ.Body.Close()
	if exportPQ.StatusCode != 200 || len(pqBody) < 4 || string(pqBody[:4]) != "PAR1" {
		t.Fatalf("parquet export status=%d len=%d magic=%q", exportPQ.StatusCode, len(pqBody), string(pqBody[:min(4, len(pqBody))]))
	}

	// Streaming multipart upload of a tiny synthetic snapshot.
	tinyPath := filepath.Join(t.TempDir(), "tiny.db")
	tdb, err := sql.Open("sqlite", tinyPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`PRAGMA user_version=62`,
		`CREATE TABLE day_result (day_id TEXT, algo_version INTEGER, payload_json TEXT, window_json TEXT,
			computed_at INTEGER, finalized INTEGER, skipped INTEGER, partial INTEGER, imported INTEGER,
			rhr REAL, rmssd REAL, readiness REAL)`,
		`INSERT INTO day_result VALUES ('2026-01-01', 141, '{"date":"2026-01-01","device_family":"gen5"}', '{}',
			0, 0, 0, 0, 0, 55.0, 60.0, 70.0)`,
		`CREATE TABLE metric_series (date TEXT, key TEXT, value REAL)`,
		`INSERT INTO metric_series VALUES ('2026-01-01','readiness',70.0)`,
	} {
		if _, err := tdb.Exec(stmt); err != nil {
			tdb.Close()
			t.Fatalf("tiny db: %v", err)
		}
	}
	tdb.Close()
	tinyBytes, err := os.ReadFile(tinyPath)
	if err != nil {
		t.Fatal(err)
	}
	var form bytes.Buffer
	mw := multipart.NewWriter(&form)
	fw, _ := mw.CreateFormFile("file", "tiny.db")
	_, _ = fw.Write(tinyBytes)
	_ = mw.Close()
	uploadReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/uploads", &form)
	uploadReq.Header.Set("Content-Type", mw.FormDataContentType())
	uploadResp, err := http.DefaultClient.Do(uploadReq)
	if err != nil {
		t.Fatal(err)
	}
	uploadBody, _ := io.ReadAll(uploadResp.Body)
	uploadResp.Body.Close()
	if uploadResp.StatusCode != 200 {
		t.Fatalf("upload status %d: %s", uploadResp.StatusCode, uploadBody)
	}
	var uploaded map[string]any
	if err := json.Unmarshal(uploadBody, &uploaded); err != nil {
		t.Fatalf("upload decode: %v\n%s", err, uploadBody)
	}
	if uploaded["status"] != "done" || uploaded["duplicate"] != false {
		t.Fatalf("upload = %#v", uploaded)
	}
	d2 := get("/api/v1/days/2026-01-01")
	if d2["date"] != "2026-01-01" {
		t.Fatalf("uploaded day = %#v", d2)
	}

	// The same bytes again is a content-addressed duplicate.
	uploadAgain := func(name string, data []byte) map[string]any {
		t.Helper()
		var f bytes.Buffer
		w := multipart.NewWriter(&f)
		part, _ := w.CreateFormFile("file", name)
		_, _ = part.Write(data)
		_ = w.Close()
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/uploads", &f)
		req.Header.Set("Content-Type", w.FormDataContentType())
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != 200 {
			t.Fatalf("upload %s status %d: %s", name, resp.StatusCode, raw)
		}
		var out map[string]any
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("upload %s decode: %v", name, err)
		}
		return out
	}
	dup := uploadAgain("tiny.db", tinyBytes)
	if dup["duplicate"] != true || dup["status"] != "duplicate" {
		t.Fatalf("duplicate upload = %#v", dup)
	}

	// A gzip-wrapped snapshot is sniffed and decompressed.
	var gz bytes.Buffer
	zw := gzip.NewWriter(&gz)
	_, _ = zw.Write(tinyBytes)
	_ = zw.Close()
	gzRun := uploadAgain("tiny.db.gz", gz.Bytes())
	if gzRun["status"] != "done" {
		t.Fatalf("gzip upload = %#v", gzRun)
	}
	if int(gzRun["bytes"].(float64)) != gz.Len() {
		t.Fatalf("gzip upload bytes = %v want %d", gzRun["bytes"], gz.Len())
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
