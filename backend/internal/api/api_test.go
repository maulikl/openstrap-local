package api_test

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/api"
	"openstrap-local/internal/ingest"
	"openstrap-local/internal/store"

	_ "modernc.org/sqlite"
)

const apiBaseMs = int64(1768046400000) // 2026-01-10T12:00:00Z

func ptrF(v float64) *float64 { return &v }
func ptrI(v int64) *int64     { return &v }

func createAPISyntheticExport(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	stmts := []string{
		`PRAGMA user_version=62`,
		`CREATE TABLE day_result (day_id TEXT, algo_version INTEGER, payload_json TEXT, window_json TEXT,
			computed_at INTEGER, finalized INTEGER, skipped INTEGER, partial INTEGER, imported INTEGER,
			rhr REAL, rmssd REAL, readiness REAL, source TEXT)`,
		`CREATE TABLE metric_series (date TEXT, key TEXT, value REAL)`,
		`CREATE TABLE metric_series_version (date TEXT, algo_version INTEGER, source TEXT,
			device_family TEXT, coverage_devices TEXT, priority_hash TEXT)`,
		`CREATE TABLE sessions (id TEXT, start_ts INTEGER, end_ts INTEGER, type TEXT, status TEXT,
			calories REAL, strain REAL, max_hr REAL, duration_min REAL, zone_min_json TEXT, steps INTEGER,
			hrr_bpm REAL, source TEXT, private INTEGER, device_family TEXT, created_at INTEGER,
			avg_hr REAL, vo2max_estimate REAL, end_ts_fabricated INTEGER, rpe REAL)`,
		`CREATE TABLE decoded_onehz (device_id TEXT, ts_ms INTEGER, rec_ts INTEGER, counter INTEGER,
			hr INTEGER, ax REAL, ay REAL, az REAL, spo2_red_raw INTEGER, spo2_ir_raw INTEGER,
			skin_temp_raw INTEGER, step_count INTEGER, step_cadence INTEGER, activity_class INTEGER,
			skin_temp_c REAL, on_wrist INTEGER, hr_valid INTEGER, hr_alt INTEGER, ambient_raw INTEGER,
			device_family TEXT, source TEXT, temp_ch2_c REAL, temp_ch3_c REAL,
			signal_quality_logvar REAL, dyn_accel_g REAL, ts_subsec INTEGER, band_sleep_state INTEGER,
			dev_rmssd_ms REAL, dev_resp_brpm REAL)`,
		`CREATE TABLE decoded_rr (device_id TEXT, ts_ms INTEGER, rec_ts INTEGER, beat_index INTEGER,
			rr_ts_ms INTEGER, rr_ms INTEGER, device_family TEXT, source TEXT, beat_ts_ms INTEGER)`,
		`CREATE TABLE substrate_archive (device_id TEXT, utc_day INTEGER, codec INTEGER,
			from_ts INTEGER, to_ts INTEGER, onehz_rows INTEGER, rr_rows INTEGER,
			fingerprint INTEGER, blob BLOB)`,
		`CREATE TABLE band_battery (device_id TEXT, ts INTEGER, battery_pct REAL, charging INTEGER,
			wrist_on INTEGER, millivolts INTEGER, charge_units INTEGER, source TEXT)`,
		`CREATE TABLE band_events (device_id TEXT, hex TEXT, event_id INTEGER, name TEXT,
			ts INTEGER, payload_json TEXT, captured_at INTEGER)`,
		`CREATE TABLE raw_archive_frames (device_id TEXT, hash BLOB, counter INTEGER,
			packet_type INTEGER, rec_ts INTEGER, captured_at INTEGER, reason TEXT, hex TEXT, frame BLOB)`,
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range stmts {
		if _, err := tx.Exec(q); err != nil {
			tx.Rollback()
			t.Fatalf("schema %q: %v", q, err)
		}
	}
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(q, args...); err != nil {
			tx.Rollback()
			t.Fatalf("insert %q: %v", q, err)
		}
	}

	baseDate := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	const nDays = 40
	dates := make([]string, nDays)
	strain := make([]float64, nDays)
	for i := 0; i < nDays; i++ {
		dates[i] = baseDate.AddDate(0, 0, i).Format("2006-01-02")
		if i < 33 {
			strain[i] = 8 + 2*math.Sin(float64(i)*0.75)
		} else {
			strain[i] = 18
		}
	}
	last7TST := []float64{420, 430, 440, 410, 430, 420, 400}
	specialDate := time.Date(2026, 1, 10, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	baseSec := apiBaseMs / 1000
	specialPayload := fmt.Sprintf(`{"date":"%s","device_family":"gen5",`+
		`"scalars":{"readiness":72.5,"custom_scalar":99},`+
		`"sleep":{"window":{"start":%d,"end":%d},"accounting":{"tstMin":430}},`+
		`"series":{"hr_curve":{"t0":%d,"dt":60,"v":[70,71,null,73]},`+
		`"custom_curve":{"t0":100,"dt":30,"v":[1,2,3]},`+
		`"zone_timeline":{"t0":%d,"dt":60,"v":[1,2]},`+
		`"hypnogram":[{"start":%d,"end":%d,"stage":"light"},{"start":%d,"end":%d,"stage":"deep"}]},`+
		`"activity_curve":{"t0":10,"dt":60,"v":[5,6]}}`,
		specialDate, baseSec-3600, baseSec+28800, baseSec, baseSec,
		baseSec-3600, baseSec, baseSec, baseSec+3600)

	metricStmt, err := tx.Prepare(`INSERT INTO metric_series VALUES (?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < nDays; i++ {
		date := dates[i]
		prev := 8.0
		if i > 0 {
			prev = strain[i-1]
		}
		norm := (prev - 8) / 4
		readiness := 72 - 4*norm + 1.5*math.Sin(float64(i)*1.7)
		rmssd := 62 - 6*norm + 3*math.Cos(float64(i)*1.3)
		rhr := 54 - 2*norm + 1.2*math.Cos(float64(i)*1.1)
		resp := 14.5 + 0.3*math.Sin(float64(i)*0.9)
		tst := 445 + 15*math.Sin(float64(i)*0.6)
		if i >= 33 {
			tst = last7TST[i-33]
		}
		rem := tst * 0.22
		deep := tst * 0.18
		light := tst - rem - deep
		eff := 88 + 3*math.Sin(float64(i)*0.55)

		payload := fmt.Sprintf(`{"date":"%s","device_family":"gen5"}`, date)
		if date == specialDate {
			payload = specialPayload
		}
		imported := 0
		algo := 141
		source := ""
		if i < 20 {
			imported = 1
			algo = 140
			source = "whoop_export"
		}
		mustExec(`INSERT INTO day_result VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			date, algo, payload, `{}`, baseSec, 1, 0, 0, imported, rhr, rmssd, readiness, source)

		vals := map[string]float64{
			"readiness": readiness, "rmssd": rmssd, "rhr": rhr, "strain": strain[i],
			"tst_min": tst, "efficiency": eff, "resp_rate": resp, "spo2": 96.5,
			"calories_total": 2200, "rem_min": rem, "deep_min": deep, "light_min": light,
		}
		for k, v := range vals {
			if _, err := metricStmt.Exec(date, k, v); err != nil {
				metricStmt.Close()
				t.Fatal(err)
			}
		}
	}
	metricStmt.Close()

	// Sessions: one overlaps the 1 Hz stream on 2026-01-10; three are recent.
	startOf := func(date string, hour int) int64 {
		d, err := time.Parse("2006-01-02", date)
		if err != nil {
			t.Fatal(err)
		}
		return d.Add(time.Duration(hour) * time.Hour).Unix()
	}
	type sessionSpec struct {
		id, typ, date string
		hour          int
		dur, strain   float64
		maxHR, avgHR  float64
		calories      float64
	}
	specs := []sessionSpec{
		{"sess-overlap", "run", "2026-01-10", 12, 42.5, 11.25, 181.5, 142.25, 500.5},
		{"sess-run-2", "run", "2026-02-01", 10, 30.5, 9.5, 175.5, 138.25, 300.5},
		{"sess-run-3", "run", "2026-02-03", 10, 45.75, 12.5, 185.0, 150.0, 350.5},
		{"sess-ride-4", "ride", "2026-02-05", 10, 60.25, 8.5, 160.0, 130.0, 400.5},
		{"sess-run-5", "run", "2026-02-07", 10, 25.5, 7.5, 170.0, 135.0, 250.5},
	}
	for _, s := range specs {
		start := startOf(s.date, s.hour)
		if s.id == "sess-overlap" {
			start = baseSec
		}
		end := start + int64(s.dur*60)
		mustExec(`INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			s.id, start, end, s.typ, "recorded", s.calories, s.strain, s.maxHR, s.dur,
			`{"z1":10.5}`, 5000, 22.5, "band", 0, "gen5", 1, s.avgHR, 54.5, 0, 7.5)
	}

	// 120 live 1 Hz rows on 2026-01-10 12:00:00..12:01:59 UTC.
	onehzStmt, err := tx.Prepare(`INSERT INTO decoded_onehz
		(device_id, ts_ms, rec_ts, counter, hr, ax, ay, az, skin_temp_c, dyn_accel_g,
		 signal_quality_logvar, band_sleep_state, step_count, device_family, source)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 120; i++ {
		ts := apiBaseMs + int64(i)*1000
		if _, err := onehzStmt.Exec("dev-api", ts, baseSec+int64(i), i, 60+i%20,
			0.1, -0.2, 0.98, 33+float64(i%10)/10.0, 0.2, -3.0, 1+(i%2), 100+i, "gen5", "band"); err != nil {
			onehzStmt.Close()
			t.Fatal(err)
		}
	}
	onehzStmt.Close()

	// 30 beats on the same window.
	rrStmt, err := tx.Prepare(`INSERT INTO decoded_rr
		(device_id, ts_ms, rec_ts, beat_index, rr_ts_ms, rr_ms, device_family, source, beat_ts_ms)
		VALUES (?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 30; i++ {
		ts := apiBaseMs + int64(i)*1000
		rrVal := int64(800 + ((i%7)-3)*25)
		if _, err := rrStmt.Exec("dev-api", ts, baseSec+int64(i), i, ts+rrVal, rrVal, "gen5", "band", ts); err != nil {
			rrStmt.Close()
			t.Fatal(err)
		}
	}
	rrStmt.Close()

	// Deliberately corrupted archive blob -> quarantine row.
	mustExec(`INSERT INTO substrate_archive VALUES (?,?,?,?,?,?,?,?,?)`,
		"dev-bad", 20464, 1, 0, 0, 2, 0, int64(12345), []byte("corrupted osa1 blob"))

	mustExec(`INSERT INTO band_battery VALUES (?,?,?,?,?,?,?,?)`, "dev-api", baseSec, 85.5, 1, 1, 4200, 100, "band")
	mustExec(`INSERT INTO band_battery VALUES (?,?,?,?,?,?,?,?)`, "dev-api", baseSec+60, 80.0, 0, 1, 4180, 99, "band")
	mustExec(`INSERT INTO band_events VALUES (?,?,?,?,?,?,?)`, "dev-api", "aa", 1, "wake", baseSec+10, `{"motion":1}`, apiBaseMs+10000)
	mustExec(`INSERT INTO band_events VALUES (?,?,?,?,?,?,?)`, "dev-api", "ab", 2, "sleep", baseSec+70, `{}`, apiBaseMs+70000)
	// raw frames: seconds captured_at, ms captured_at, and rec_ts overriding captured_at.
	mustExec(`INSERT INTO raw_archive_frames VALUES (?,?,?,?,?,?,?,?,?)`,
		"dev-api", []byte("frame-1"), 1, 2, nil, baseSec+20, "retry", "dead", []byte{1, 2})
	mustExec(`INSERT INTO raw_archive_frames VALUES (?,?,?,?,?,?,?,?,?)`,
		"dev-api", []byte("frame-2"), 2, 2, nil, apiBaseMs+30000, "retry", "beef", []byte{3})
	mustExec(`INSERT INTO raw_archive_frames VALUES (?,?,?,?,?,?,?,?,?)`,
		"dev-api", []byte("frame-3"), 3, 2, baseSec+40, apiBaseMs+999999, "timeout", "cafe", []byte{4})

	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

func createBandOnlyExport(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const baseSec = int64(1768000000)
	for _, q := range []string{
		`PRAGMA user_version=62`,
		`CREATE TABLE band_battery (device_id TEXT, ts INTEGER, battery_pct REAL, charging INTEGER,
			wrist_on INTEGER, millivolts INTEGER, charge_units INTEGER, source TEXT)`,
		`CREATE TABLE band_events (device_id TEXT, hex TEXT, event_id INTEGER, name TEXT,
			ts INTEGER, payload_json TEXT, captured_at INTEGER)`,
		`CREATE TABLE raw_archive_frames (device_id TEXT, hash BLOB, counter INTEGER,
			packet_type INTEGER, rec_ts INTEGER, captured_at INTEGER, reason TEXT, hex TEXT, frame BLOB)`,
		fmt.Sprintf(`INSERT INTO band_battery VALUES ('dev-band', %d, 91.5, 0, 1, 4200, 100, 'band')`, baseSec),
		fmt.Sprintf(`INSERT INTO band_battery VALUES ('dev-band', %d, 90.0, 0, 1, 4190, 99, 'band')`, baseSec+60),
		fmt.Sprintf(`INSERT INTO band_events VALUES ('dev-band', 'aa', 1, 'wake', %d, '{"m":1}', %d)`, baseSec+10, baseSec+10),
		fmt.Sprintf(`INSERT INTO band_events VALUES ('dev-band', 'ab', 2, 'sleep', %d, '{}', %d)`, baseSec+70, baseSec+70),
		fmt.Sprintf(`INSERT INTO raw_archive_frames VALUES ('dev-band', x'01', 1, 2, NULL, %d, 'retry', 'aa', x'02')`, baseSec+20),
		fmt.Sprintf(`INSERT INTO raw_archive_frames VALUES ('dev-band', x'02', 2, 2, NULL, %d, 'retry', 'bb', x'03')`, (baseSec+30)*1000),
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("band-only %q: %v", q, err)
		}
	}
}

type cliResp struct {
	Status int
	Header http.Header
	Body   []byte
	JSON   map[string]any
}

func doRequest(t *testing.T, method, url string, body []byte, headers map[string]string) cliResp {
	t.Helper()
	var rdr io.Reader
	if body != nil {
		rdr = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, url, rdr)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, url, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	out := cliResp{Status: resp.StatusCode, Header: resp.Header.Clone(), Body: raw}
	if strings.Contains(resp.Header.Get("Content-Type"), "application/json") {
		_ = json.Unmarshal(raw, &out.JSON)
	}
	return out
}

func getReq(t *testing.T, base, path string) cliResp {
	t.Helper()
	return doRequest(t, http.MethodGet, base+path, nil, nil)
}

func jsonReq(t *testing.T, method, base, path, body string) cliResp {
	t.Helper()
	return doRequest(t, method, base+path, []byte(body), map[string]string{"Content-Type": "application/json"})
}

func mustOK(t *testing.T, r cliResp, what string) cliResp {
	t.Helper()
	if r.Status != http.StatusOK {
		t.Fatalf("%s status = %d, body = %s", what, r.Status, r.Body)
	}
	return r
}

func obj(t *testing.T, v any) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("expected JSON object, got %T (%v)", v, v)
	}
	return m
}

func arr(t *testing.T, v any) []any {
	t.Helper()
	a, ok := v.([]any)
	if !ok {
		t.Fatalf("expected JSON array, got %T (%v)", v, v)
	}
	return a
}

func text(t *testing.T, v any) string {
	t.Helper()
	s, ok := v.(string)
	if !ok {
		t.Fatalf("expected string, got %T (%v)", v, v)
	}
	return s
}

func num(t *testing.T, v any) float64 {
	t.Helper()
	f, ok := v.(float64)
	if !ok {
		t.Fatalf("expected number, got %T (%v)", v, v)
	}
	return f
}

func field(t *testing.T, m map[string]any, key string) any {
	t.Helper()
	v, ok := m[key]
	if !ok {
		t.Fatalf("missing key %q in %v", key, m)
	}
	return v
}

func uploadExport(t *testing.T, baseURL, filename string, data []byte, query string) (cliResp, map[string]any) {
	t.Helper()
	var form bytes.Buffer
	mw := multipart.NewWriter(&form)
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	r := doRequest(t, http.MethodPost, baseURL+"/api/v1/uploads"+query, form.Bytes(),
		map[string]string{"Content-Type": mw.FormDataContentType()})
	return r, r.JSON
}

func TestAPIEndToEndHermetic(t *testing.T) {
	t.Setenv("AUTH_TOKEN", "")
	t.Setenv("CORS_ORIGINS", "")

	dataDir := t.TempDir()
	staticDir := filepath.Join(t.TempDir(), "web")
	if err := os.MkdirAll(filepath.Join(staticDir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staticDir, "index.html"), []byte("<html>SPA-INDEX-MARKER</html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staticDir, "assets", "app-abc.js"), []byte("console.log('asset');"), 0o644); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(dataDir, "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	eng, err := analytics.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer eng.Close()
	ing := ingest.New(dataDir, st, eng)
	watcher := ingest.NewWatcher(ing, time.Hour)
	srv := api.New(st, eng, ing, watcher, dataDir, staticDir, "test-version")
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// --- Empty state ---
	health0 := mustOK(t, getReq(t, ts.URL, "/api/v1/health"), "health before upload").JSON
	if health0["ok"] != true || health0["hasData"] != false || health0["duckdbReady"] != true ||
		health0["authRequired"] != false || health0["version"] != "test-version" {
		t.Fatalf("empty health = %#v", health0)
	}
	status0 := mustOK(t, getReq(t, ts.URL, "/api/v1/status"), "status before upload").JSON
	if status0["hasData"] != false || status0["latestSnapshot"] != nil {
		t.Fatalf("empty status = %#v", status0)
	}
	dr0 := obj(t, status0["dateRanges"])
	if sess, present := dr0["sessions"]; !present || sess != nil {
		t.Fatalf("empty dateRanges.sessions = %v (present=%v), want null", sess, present)
	}
	if len(arr(t, status0["algoVersions"])) != 0 {
		t.Fatalf("empty algoVersions = %v", status0["algoVersions"])
	}
	uploads0 := mustOK(t, getReq(t, ts.URL, "/api/v1/uploads"), "uploads before upload").JSON
	if len(arr(t, uploads0["uploads"])) != 0 {
		t.Fatalf("empty uploads = %#v", uploads0)
	}

	// --- Upload the synthetic export ---
	exportPath := filepath.Join(t.TempDir(), "synthetic.db")
	createAPISyntheticExport(t, exportPath)
	exportBytes, err := os.ReadFile(exportPath)
	if err != nil {
		t.Fatal(err)
	}
	uploadResp, run := uploadExport(t, ts.URL, "synthetic.db", exportBytes, "")
	if uploadResp.Status != http.StatusOK {
		t.Fatalf("upload status = %d body=%s", uploadResp.Status, uploadResp.Body)
	}
	if run["status"] != "done" || run["duplicate"] != false || run["filename"] != "synthetic.db" {
		t.Fatalf("upload run = %#v", run)
	}
	sum := sha256.Sum256(exportBytes)
	if run["sha256"] != hex.EncodeToString(sum[:]) || int(num(t, run["bytes"])) != len(exportBytes) ||
		int(num(t, run["schemaVersion"])) != 62 {
		t.Fatalf("upload metadata = %#v", run)
	}
	stats := obj(t, run["stats"])
	if int(num(t, stats["daysUpserted"])) != 40 || int(num(t, stats["sessionsUpserted"])) != 5 ||
		int(num(t, stats["oneHzRows"])) != 120 || int(num(t, stats["rrRows"])) != 30 ||
		int(num(t, stats["archiveBucketsDecoded"])) != 0 || int(num(t, stats["quarantinedBuckets"])) != 1 {
		t.Fatalf("upload stats = %#v", stats)
	}

	// --- Health/status/uploads after ingest ---
	health := mustOK(t, getReq(t, ts.URL, "/api/v1/health"), "health").JSON
	if health["hasData"] != true || health["ok"] != true || health["authRequired"] != false {
		t.Fatalf("health = %#v", health)
	}
	uploads := mustOK(t, getReq(t, ts.URL, "/api/v1/uploads"), "uploads").JSON
	ulist := arr(t, uploads["uploads"])
	if len(ulist) != 1 {
		t.Fatalf("uploads list = %#v", uploads)
	}
	u0 := obj(t, ulist[0])
	if u0["status"] != "done" || u0["uploadId"] != run["uploadId"] || u0["duplicate"] != false {
		t.Fatalf("upload entry = %#v", u0)
	}
	if _, hasErr := u0["error"]; hasErr {
		t.Fatalf("successful upload should omit error: %#v", u0)
	}

	status := mustOK(t, getReq(t, ts.URL, "/api/v1/status"), "status").JSON
	if status["hasData"] != true || int(num(t, status["schemaVersion"])) != 62 {
		t.Fatalf("status = %#v", status)
	}
	snap := obj(t, status["latestSnapshot"])
	if snap["filename"] != "synthetic.db" || int(num(t, snap["schemaVersion"])) != 62 {
		t.Fatalf("latestSnapshot = %#v", snap)
	}
	counts := obj(t, status["counts"])
	wantCounts := map[string]int{
		"days": 40, "nativeDays": 20, "importedDays": 20, "sessions": 5,
		"oneHzRows": 120, "rrRows": 30, "archiveBuckets": 0, "batteryRows": 2,
		"bandEvents": 2, "rawFrames": 3, "quarantinedBuckets": 1,
	}
	for k, want := range wantCounts {
		if got := int(num(t, counts[k])); got != want {
			t.Errorf("status counts[%s] = %d, want %d", k, got, want)
		}
	}
	dr := obj(t, status["dateRanges"])
	daily := obj(t, dr["daily"])
	if daily["min"] != "2026-01-01" || daily["max"] != "2026-02-09" {
		t.Fatalf("daily range = %#v", daily)
	}
	onehr := obj(t, dr["oneHz"])
	if int64(num(t, onehr["minTsMs"])) != apiBaseMs ||
		int64(num(t, onehr["maxTsMs"])) != apiBaseMs+119000 {
		t.Fatalf("oneHz range = %#v", onehr)
	}
	sessRange := obj(t, dr["sessions"])
	lastSessionDate, _ := time.Parse("2006-01-02", "2026-02-07")
	wantSessionMaxMs := lastSessionDate.Add(10*time.Hour).Unix() * 1000
	if int64(num(t, sessRange["minTsMs"])) != apiBaseMs ||
		int64(num(t, sessRange["maxTsMs"])) != wantSessionMaxMs {
		t.Fatalf("sessions range = %#v, want max %d", sessRange, wantSessionMaxMs)
	}
	storage := obj(t, status["storage"])
	if num(t, storage["snapshotsBytes"]) <= 0 || num(t, storage["parquetBytes"]) <= 0 || num(t, storage["metaBytes"]) <= 0 {
		t.Fatalf("storage = %#v", storage)
	}
	algoVersions := arr(t, status["algoVersions"])
	if len(algoVersions) != 2 || num(t, algoVersions[0]) != 140 || num(t, algoVersions[1]) != 141 {
		t.Fatalf("algoVersions = %#v", algoVersions)
	}
	if !strings.Contains(text(t, status["inboxPath"]), "inbox") {
		t.Fatalf("inboxPath = %v", status["inboxPath"])
	}

	// --- Overview ---
	overview := mustOK(t, getReq(t, ts.URL, "/api/v1/overview"), "overview").JSON
	if overview["hasData"] != true {
		t.Fatalf("overview = %#v", overview)
	}
	latest := obj(t, overview["latestDay"])
	if latest["date"] != "2026-02-09" || latest["source"] != "band" || latest["imported"] != false {
		t.Fatalf("latestDay = %#v", latest)
	}
	latestMetrics := obj(t, latest["metrics"])
	for _, k := range []string{"readiness", "rmssd", "rhr", "strain", "tst_min"} {
		if latestMetrics[k] == nil {
			t.Errorf("latest metric %s is nil: %#v", k, latestMetrics)
		}
	}
	if n := len(arr(t, overview["recentDays"])); n != 30 {
		t.Fatalf("recentDays len = %d, want 30", n)
	}
	baselines := obj(t, overview["baselines28d"])
	if len(baselines) < 7 || baselines["readiness"] == nil {
		t.Fatalf("baselines28d = %#v", baselines)
	}
	deltas := obj(t, overview["deltas"])
	if len(deltas) < 7 || deltas["readiness"] == nil {
		t.Fatalf("deltas = %#v", deltas)
	}
	if len(arr(t, overview["topInsights"])) == 0 {
		t.Fatalf("topInsights empty: %#v", overview["topInsights"])
	}
	bs := obj(t, overview["bandStatus"])
	if int(num(t, bs["oneHzRows"])) != 120 || int(num(t, bs["rrRows"])) != 30 ||
		bs["deviceFamily"] != "gen5" || num(t, bs["latestBatteryPct"]) != 80.0 ||
		int64(num(t, bs["lastSeenTsMs"])) != apiBaseMs+119000 {
		t.Fatalf("bandStatus = %#v", bs)
	}
	if math.Abs(num(t, bs["oneHzSpanHours"])-119000.0/3600000.0) > 1e-9 {
		t.Fatalf("oneHzSpanHours = %v", bs["oneHzSpanHours"])
	}
	ws := obj(t, overview["workoutSummary30d"])
	if int(num(t, ws["count"])) != 4 || math.Abs(num(t, ws["totalMin"])-162.0) > 1e-9 ||
		math.Abs(num(t, ws["totalStrain"])-38.0) > 1e-9 || math.Abs(num(t, ws["totalCalories"])-1302.0) > 1e-9 {
		t.Fatalf("workoutSummary30d = %#v", ws)
	}

	// --- Trends ---
	trends := mustOK(t, getReq(t, ts.URL, "/api/v1/trends?metrics=readiness,rmssd"), "trends").JSON
	if trends["from"] != "2026-01-01" || trends["to"] != "2026-02-09" || len(arr(t, trends["days"])) != 40 {
		t.Fatalf("trends range = %#v", trends)
	}
	summ := obj(t, trends["summary"])
	if len(summ) != 2 || obj(t, summ["readiness"])["count"].(float64) != 40 ||
		obj(t, summ["readiness"])["mean"] == nil || obj(t, summ["readiness"])["p50"] == nil ||
		obj(t, summ["readiness"])["baseline28d"] == nil {
		t.Fatalf("trends summary = %#v", summ)
	}
	seams := arr(t, trends["seams"])
	if len(seams) != 1 {
		t.Fatalf("trends seams = %#v, want 1", seams)
	}
	seam := obj(t, seams[0])
	if seam["date"] != "2026-01-21" || seam["reason"] != "source_and_algo_change" ||
		seam["fromSource"] != "whoop_export" || seam["toSource"] != "band" ||
		num(t, seam["fromAlgo"]) != 140 || num(t, seam["toAlgo"]) != 141 {
		t.Fatalf("seam = %#v", seam)
	}
	// Seam at the start of an explicit window is still surfaced by comparing
	// with the preceding stored day.
	windowed := mustOK(t, getReq(t, ts.URL, "/api/v1/trends?from=2026-01-21&to=2026-01-25&metrics=readiness"), "windowed trends").JSON
	if len(arr(t, windowed["days"])) != 5 || len(arr(t, windowed["seams"])) != 1 {
		t.Fatalf("windowed trends = days:%d seams:%d", len(arr(t, windowed["days"])), len(arr(t, windowed["seams"])))
	}
	// Same-provenance window has no seam.
	noSeam := mustOK(t, getReq(t, ts.URL, "/api/v1/trends?from=2026-01-02&to=2026-01-05&metrics=readiness"), "same-prov trends").JSON
	if len(arr(t, noSeam["seams"])) != 0 {
		t.Fatalf("unexpected seam in same-prov window: %#v", noSeam["seams"])
	}
	badMetric := getReq(t, ts.URL, "/api/v1/trends?metrics=readiness,not_a_metric")
	if badMetric.Status != http.StatusBadRequest || !strings.Contains(text(t, badMetric.JSON["error"]), "unknown metric") {
		t.Fatalf("unknown metric response = %d %s", badMetric.Status, badMetric.Body)
	}

	// --- Day detail ---
	day := mustOK(t, getReq(t, ts.URL, "/api/v1/days/2026-01-10"), "day detail").JSON
	if day["date"] != "2026-01-10" || day["source"] != "whoop_export" || day["imported"] != true ||
		day["finalized"] != true || day["hasOneHz"] != true || day["deviceFamily"] != "gen5" {
		t.Fatalf("day detail header = %#v", day)
	}
	scalars := obj(t, day["scalars"])
	if num(t, scalars["readiness"]) != 72.5 || scalars["custom_scalar"] == nil {
		t.Fatalf("day scalars = %#v", scalars)
	}
	sleep := obj(t, day["sleep"])
	if sleep["window"] == nil || sleep["accounting"] == nil {
		t.Fatalf("day sleep = %#v", sleep)
	}
	hypno := arr(t, sleep["hypnogram"])
	if len(hypno) != 2 || obj(t, hypno[0])["stage"] != "light" || obj(t, hypno[1])["stage"] != "deep" ||
		int64(num(t, obj(t, hypno[0])["start"])) != (apiBaseMs/1000-3600)*1000 {
		t.Fatalf("hypnogram = %#v", hypno)
	}
	seriesMap := obj(t, day["series"])
	hrCurve := obj(t, seriesMap["hr_curve"])
	if len(arr(t, hrCurve["t"])) != 4 || len(arr(t, hrCurve["v"])) != 4 ||
		int64(num(t, arr(t, hrCurve["t"])[0])) != apiBaseMs || arr(t, hrCurve["v"])[2] != nil {
		t.Fatalf("hr_curve = %#v", hrCurve)
	}
	customCurve := obj(t, seriesMap["custom_curve"])
	if len(arr(t, customCurve["v"])) != 3 || num(t, arr(t, customCurve["v"])[0]) != 1 ||
		int64(num(t, arr(t, customCurve["t"])[1])) != 130000 {
		t.Fatalf("unknown series custom_curve = %#v", customCurve)
	}
	zone := obj(t, seriesMap["zone_timeline"])
	if len(arr(t, zone["v"])) != 2 || num(t, arr(t, zone["v"])[1]) != 2 {
		t.Fatalf("zone_timeline passthrough = %#v", zone)
	}
	if _, ok := seriesMap["activity_curve"]; !ok {
		t.Fatalf("activity_curve missing: %#v", seriesMap)
	}
	if n := len(arr(t, day["sessions"])); n != 1 || obj(t, arr(t, day["sessions"])[0])["id"] != "sess-overlap" {
		t.Fatalf("day sessions = %#v", day["sessions"])
	}
	dayNative := mustOK(t, getReq(t, ts.URL, "/api/v1/days/2026-02-09"), "later day").JSON
	if dayNative["source"] != "band" || dayNative["imported"] != false || dayNative["hasOneHz"] != false {
		t.Fatalf("native day = %#v", dayNative)
	}
	if len(arr(t, dayNative["sessions"])) != 0 {
		t.Fatalf("native day sessions = %#v", dayNative["sessions"])
	}
	if _, ok := obj(t, dayNative["scalars"])["readiness"]; !ok {
		t.Fatalf("native day scalars = %#v", dayNative["scalars"])
	}
	if missing := getReq(t, ts.URL, "/api/v1/days/2020-01-01"); missing.Status != http.StatusNotFound {
		t.Fatalf("missing day status = %d", missing.Status)
	}
	if badDate := getReq(t, ts.URL, "/api/v1/days/not-a-date"); badDate.Status != http.StatusBadRequest {
		t.Fatalf("bad date status = %d", badDate.Status)
	}

	// --- Raw endpoints ---
	ranges := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/ranges"), "raw ranges").JSON
	if ranges["hasRaw"] != true || int(num(t, ranges["totalOneHzRows"])) != 120 ||
		int(num(t, ranges["totalRrRows"])) != 30 || int64(num(t, ranges["minTsMs"])) != apiBaseMs ||
		int64(num(t, ranges["maxTsMs"])) != apiBaseMs+119000 {
		t.Fatalf("raw ranges = %#v", ranges)
	}
	if devs := arr(t, ranges["devices"]); len(devs) != 1 || devs[0] != "dev-api" {
		t.Fatalf("raw devices = %#v", devs)
	}
	avDays := arr(t, ranges["availableDays"])
	if len(avDays) != 1 {
		t.Fatalf("availableDays = %#v", avDays)
	}
	av := obj(t, avDays[0])
	if av["date"] != "2026-01-10" || av["oneHzRows"].(float64) != 120 || av["rrRows"].(float64) != 30 ||
		av["fromArchive"] != false || int64(num(t, av["utcDay"])) != apiBaseMs/86400000 {
		t.Fatalf("available day = %#v", av)
	}

	rawSeries := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/series"), "raw series").JSON
	if rawSeries["mode"] != "raw" || int(num(t, rawSeries["totalRows"])) != 120 || len(arr(t, rawSeries["ts"])) != 120 {
		t.Fatalf("raw series = %#v", rawSeries)
	}
	rawMap := obj(t, rawSeries["raw"])
	for _, fld := range []string{"hr", "skin_temp_c", "dyn_accel_g", "signal_quality_logvar", "band_sleep_state", "step_count"} {
		if len(arr(t, rawMap[fld])) != 120 {
			t.Errorf("raw series field %s len = %d", fld, len(arr(t, rawMap[fld])))
		}
	}
	rawStats := obj(t, obj(t, rawSeries["stats"])["hr"])
	if int(num(t, rawStats["nonNullCount"])) != 120 || num(t, rawStats["min"]) != 60 || num(t, rawStats["max"]) != 79 {
		t.Fatalf("raw hr stats = %#v", rawStats)
	}
	bucketed := mustOK(t, getReq(t, ts.URL, fmt.Sprintf(
		"/api/v1/raw/series?from=%d&to=%d&px=10&fields=hr,skin_temp_c", apiBaseMs, apiBaseMs+119000)), "bucketed series").JSON
	if bucketed["mode"] != "bucketed" || num(t, bucketed["bucketMs"]) <= 0 || int(num(t, bucketed["totalRows"])) != 120 {
		t.Fatalf("bucketed series = %#v", bucketed)
	}
	if buckets, ok := obj(t, bucketed["buckets"])["hr"].(map[string]any); !ok || len(arr(t, buckets["count"])) == 0 {
		t.Fatalf("bucketed series buckets = %#v", bucketed["buckets"])
	}
	badField := getReq(t, ts.URL, "/api/v1/raw/series?fields=not_a_field")
	if badField.Status != http.StatusBadRequest {
		t.Fatalf("unknown raw field status = %d", badField.Status)
	}

	rawRR := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/rr"), "raw rr").JSON
	if rawRR["mode"] != "beats" || len(arr(t, rawRR["ts"])) != 30 || len(arr(t, rawRR["rrMs"])) != 30 {
		t.Fatalf("raw rr = %#v", rawRR)
	}
	rrStats := obj(t, rawRR["stats"])
	if int(num(t, rrStats["count"])) != 30 || rrStats["meanRrMs"] == nil || rrStats["rmssdMs"] == nil ||
		rrStats["sdnnMs"] == nil || rrStats["pnn50Pct"] == nil || num(t, rrStats["minRrMs"]) != 725 ||
		num(t, rrStats["maxRrMs"]) != 875 {
		t.Fatalf("raw rr stats = %#v", rrStats)
	}
	rrBucketed := mustOK(t, getReq(t, ts.URL, fmt.Sprintf(
		"/api/v1/raw/rr?from=%d&to=%d&px=5", apiBaseMs, apiBaseMs+29000)), "bucketed rr").JSON
	if rrBucketed["mode"] != "bucketed" || rrBucketed["buckets"] == nil {
		t.Fatalf("bucketed rr = %#v", rrBucketed)
	}
	rrB := obj(t, rrBucketed["buckets"])
	if len(arr(t, rrB["count"])) == 0 || len(arr(t, rrB["rmssd"])) == 0 {
		t.Fatalf("bucketed rr buckets = %#v", rrB)
	}

	band := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/band"), "raw band").JSON
	battery := arr(t, band["battery"])
	events := arr(t, band["events"])
	if len(battery) != 2 || num(t, obj(t, battery[0])["pct"]) != 85.5 ||
		int64(num(t, obj(t, battery[1])["tsMs"])) != (apiBaseMs/1000+60)*1000 {
		t.Fatalf("band battery = %#v", battery)
	}
	if len(events) != 2 || obj(t, events[0])["name"] != "wake" || obj(t, events[1])["name"] != "sleep" {
		t.Fatalf("band events = %#v", events)
	}
	eventCounts := obj(t, band["eventCounts"])
	if num(t, eventCounts["wake"]) != 1 || num(t, eventCounts["sleep"]) != 1 {
		t.Fatalf("eventCounts = %#v", eventCounts)
	}
	rawArchive := obj(t, band["rawArchiveSummary"])
	if int(num(t, rawArchive["count"])) != 3 {
		t.Fatalf("rawArchiveSummary = %#v", rawArchive)
	}
	reasons := obj(t, rawArchive["reasons"])
	if num(t, reasons["retry"]) != 2 || num(t, reasons["timeout"]) != 1 {
		t.Fatalf("raw archive reasons = %#v", reasons)
	}

	// --- Sessions ---
	sessions := mustOK(t, getReq(t, ts.URL, "/api/v1/sessions"), "sessions").JSON
	if int(num(t, sessions["totalCount"])) != 5 || len(arr(t, sessions["sessions"])) != 5 {
		t.Fatalf("sessions = %#v", sessions)
	}
	sList := arr(t, sessions["sessions"])
	for _, raw := range sList {
		sm := obj(t, raw)
		if sm["id"] == "sess-overlap" {
			if num(t, sm["durationMin"]) != 42.5 || num(t, sm["maxHr"]) != 181.5 ||
				num(t, sm["avgHr"]) != 142.25 || int64(num(t, sm["startTsMs"])) != apiBaseMs {
				t.Fatalf("overlap session row = %#v", sm)
			}
		}
	}
	byType := arr(t, sessions["byType"])
	if len(byType) != 2 || obj(t, byType[0])["type"] != "run" || num(t, obj(t, byType[0])["count"]) != 4 ||
		obj(t, byType[1])["type"] != "ride" || num(t, obj(t, byType[1])["count"]) != 1 {
		t.Fatalf("sessions byType = %#v", byType)
	}
	runStat := obj(t, byType[0])
	if math.Abs(num(t, runStat["totalMin"])-144.25) > 1e-9 ||
		math.Abs(num(t, runStat["avgDurationMin"])-144.25/4) > 1e-9 ||
		math.Abs(num(t, runStat["avgStrain"])-40.75/4) > 1e-9 {
		t.Fatalf("run session stats = %#v", runStat)
	}
	filtered := mustOK(t, getReq(t, ts.URL, "/api/v1/sessions?type=run"), "sessions filter").JSON
	if int(num(t, filtered["totalCount"])) != 4 {
		t.Fatalf("filtered sessions = %#v", filtered)
	}
	rangeFiltered := mustOK(t, getReq(t, ts.URL, "/api/v1/sessions?from=2026-02-01&to=2026-02-28"), "sessions range").JSON
	if int(num(t, rangeFiltered["totalCount"])) != 4 {
		t.Fatalf("range-filtered sessions = %#v", rangeFiltered)
	}
	sessDetail := mustOK(t, getReq(t, ts.URL, "/api/v1/sessions/sess-overlap"), "session detail").JSON
	if sessDetail["hasOneHz"] != true || obj(t, sessDetail["session"])["id"] != "sess-overlap" {
		t.Fatalf("session detail = %#v", sessDetail)
	}
	if dayObj := obj(t, sessDetail["day"]); dayObj["date"] != "2026-01-10" {
		t.Fatalf("session detail day = %#v", dayObj)
	}
	if nf := getReq(t, ts.URL, "/api/v1/sessions/nope"); nf.Status != http.StatusNotFound {
		t.Fatalf("missing session status = %d", nf.Status)
	}

	// --- Deterministic insights ---
	det := mustOK(t, getReq(t, ts.URL, "/api/v1/insights/deterministic?window=30"), "deterministic").JSON
	if int(num(t, det["windowDays"])) != 30 || !strings.Contains(text(t, det["dataQualityNote"]), "30 days") {
		t.Fatalf("deterministic meta = %#v", det)
	}
	if len(arr(t, det["cards"])) == 0 {
		t.Fatalf("deterministic cards empty: %#v", det)
	}
	if len(arr(t, det["weekdayPatterns"])) != 7 || len(arr(t, det["correlations"])) == 0 {
		t.Fatalf("deterministic patterns/correlations = %#v", det)
	}
	acwr := obj(t, det["acwr"])
	if acwr["current"] == nil || len(arr(t, acwr["series"])) != 30 {
		t.Fatalf("deterministic acwr = %#v", acwr)
	}
	workoutImpacts := arr(t, det["workoutImpacts"])
	if len(workoutImpacts) == 0 || obj(t, workoutImpacts[0])["type"] != "run" ||
		num(t, obj(t, workoutImpacts[0])["count"]) != 3 {
		t.Fatalf("deterministic workoutImpacts = %#v", workoutImpacts)
	}
	sleepArch := obj(t, det["sleepArchitecture"])
	if sleepArch["avgTstMin"] == nil || sleepArch["sleepDebt7dMin"] == nil ||
		sleepArch["consistencyScore"] == nil || len(arr(t, sleepArch["trend"])) != 30 {
		t.Fatalf("deterministic sleepArchitecture = %#v", sleepArch)
	}
	rawTel := obj(t, det["rawTelemetryInsights"])
	if rawTel["available"] != true || rawTel["meanRmssdMs"] == nil || rawTel["sdnnMs"] == nil ||
		rawTel["pnn50Pct"] == nil || rawTel["goodSignalPct"] == nil ||
		int(num(t, rawTel["bandEventsCount"])) != 2 {
		t.Fatalf("rawTelemetryInsights = %#v", rawTel)
	}
	detAll := mustOK(t, getReq(t, ts.URL, "/api/v1/insights/deterministic?window=all"), "deterministic all").JSON
	if int(num(t, detAll["windowDays"])) != 40 {
		t.Fatalf("deterministic all windowDays = %v", detAll["windowDays"])
	}

	// --- AI endpoints against a local mock LLM ---
	type llmReq struct {
		path string
		auth string
		body map[string]any
	}
	var llmMu sync.Mutex
	var llmReqs []llmReq
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		llmMu.Lock()
		llmReqs = append(llmReqs, llmReq{path: r.URL.Path, auth: r.Header.Get("Authorization"), body: body})
		llmMu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": "Mock analysis summary.\n\nDetailed second paragraph."}}},
			"usage":   map[string]int{"total_tokens": 88},
		})
	}))
	defer llm.Close()

	cfg0 := mustOK(t, getReq(t, ts.URL, "/api/v1/ai/config"), "ai config empty").JSON
	if cfg0["configured"] != false || cfg0["hasApiKey"] != false || cfg0["provider"] != "openai_compat" {
		t.Fatalf("initial ai config = %#v", cfg0)
	}
	if _, leaked := cfg0["apiKey"]; leaked {
		t.Fatal("AI config leaked apiKey")
	}
	if bad := jsonReq(t, http.MethodPut, ts.URL, "/api/v1/ai/config", `{"provider":"bogus","model":"m"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("bad provider PUT status = %d", bad.Status)
	}
	if bad := jsonReq(t, http.MethodPut, ts.URL, "/api/v1/ai/config", `{`); bad.Status != http.StatusBadRequest {
		t.Fatalf("bad JSON PUT status = %d", bad.Status)
	}
	putCfg := mustOK(t, jsonReq(t, http.MethodPut, ts.URL, "/api/v1/ai/config",
		fmt.Sprintf(`{"provider":"openai_compat","baseUrl":"%s/v1","model":"api-model","apiKey":"api-key-secret"}`, llm.URL)), "ai config put").JSON
	if putCfg["configured"] != true || putCfg["hasApiKey"] != true || putCfg["model"] != "api-model" ||
		putCfg["baseUrl"] != llm.URL+"/v1" || putCfg["provider"] != "openai_compat" {
		t.Fatalf("put ai config = %#v", putCfg)
	}
	if _, leaked := putCfg["apiKey"]; leaked {
		t.Fatal("PUT ai config leaked apiKey")
	}
	// Omitting apiKey preserves the stored key.
	putCfg2 := mustOK(t, jsonReq(t, http.MethodPut, ts.URL, "/api/v1/ai/config",
		fmt.Sprintf(`{"provider":"openai_compat","baseUrl":"%s/v1","model":"api-model-2"}`, llm.URL)), "ai config put 2").JSON
	if putCfg2["hasApiKey"] != true || putCfg2["model"] != "api-model-2" || putCfg2["configured"] != true {
		t.Fatalf("put ai config without key = %#v", putCfg2)
	}
	cfg1 := mustOK(t, getReq(t, ts.URL, "/api/v1/ai/config"), "ai config get").JSON
	if cfg1["hasApiKey"] != true || cfg1["model"] != "api-model-2" {
		t.Fatalf("ai config after update = %#v", cfg1)
	}
	aiTest := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/test", `{}`), "ai test").JSON
	if aiTest["ok"] != true || aiTest["model"] != "api-model-2" || aiTest["error"] != nil {
		t.Fatalf("ai test = %#v", aiTest)
	}
	llmMu.Lock()
	if len(llmReqs) != 1 || llmReqs[0].path != "/v1/chat/completions" ||
		llmReqs[0].auth != "Bearer api-key-secret" {
		t.Fatalf("llm test request = %#v", llmReqs)
	}
	llmMu.Unlock()

	report1 := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze",
		`{"preset":"executive","windowDays":7}`), "ai analyze").JSON
	if report1["preset"] != "executive" || report1["provider"] != "openai_compat" ||
		report1["model"] != "api-model-2" || int(num(t, report1["windowDays"])) != 7 ||
		report1["title"] != "Executive wellness briefing" ||
		report1["summary"] != "Mock analysis summary." ||
		!strings.Contains(text(t, report1["markdown"]), "Detailed second paragraph.") ||
		int(num(t, report1["tokens"])) != 88 || !strings.HasPrefix(text(t, report1["id"]), "air_") {
		t.Fatalf("report1 = %#v", report1)
	}
	report2 := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze",
		`{"preset":"custom","question":"What changed?","windowDays":9999}`), "ai analyze clamped").JSON
	if int(num(t, report2["windowDays"])) != 3650 || report2["preset"] != "custom" ||
		report2["title"] != "Custom analysis" {
		t.Fatalf("report2 = %#v", report2)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze", `{"preset":"custom"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("custom without question status = %d", bad.Status)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze", `{"preset":"nope"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("unknown preset status = %d", bad.Status)
	}
	reports := mustOK(t, getReq(t, ts.URL, "/api/v1/ai/reports"), "ai reports").JSON
	rlist := arr(t, reports["reports"])
	if len(rlist) != 2 {
		t.Fatalf("reports list = %#v", reports)
	}
	reportID := text(t, report1["id"])
	delReport := mustOK(t, doRequest(t, http.MethodDelete, ts.URL+"/api/v1/ai/reports/"+reportID, nil, nil), "delete report").JSON
	if delReport["ok"] != true {
		t.Fatalf("delete report = %#v", delReport)
	}
	reports2 := mustOK(t, getReq(t, ts.URL, "/api/v1/ai/reports"), "ai reports after delete").JSON
	if len(arr(t, reports2["reports"])) != 1 {
		t.Fatalf("reports after delete = %#v", reports2)
	}
	if nf := doRequest(t, http.MethodDelete, ts.URL+"/api/v1/ai/reports/missing", nil, nil); nf.Status != http.StatusNotFound {
		t.Fatalf("delete missing report status = %d", nf.Status)
	}
	clearedCfg := mustOK(t, doRequest(t, http.MethodDelete, ts.URL+"/api/v1/ai/config", nil, nil), "delete ai config").JSON
	if clearedCfg["configured"] != false || clearedCfg["hasApiKey"] != false {
		t.Fatalf("cleared ai config = %#v", clearedCfg)
	}

	// --- SQL Workbench ---
	schema := mustOK(t, getReq(t, ts.URL, "/api/v1/sql/schema"), "sql schema").JSON
	tables := arr(t, schema["tables"])
	if len(tables) != 10 || len(arr(t, schema["presets"])) != 10 {
		t.Fatalf("sql schema tables=%d presets=%d", len(tables), len(arr(t, schema["presets"])))
	}
	tableCounts := map[string]int{
		"onehz": 120, "rr": 30, "one_min": 2, "daily_metrics": 40,
		"day_results": 40, "sessions": 5, "band_battery": 2, "band_events": 2,
	}
	for _, raw := range tables {
		tm := obj(t, raw)
		name := text(t, tm["name"])
		if len(arr(t, tm["columns"])) == 0 {
			t.Errorf("schema table %s has no columns", name)
		}
		if want, ok := tableCounts[name]; ok && int(num(t, tm["rowCount"])) != want {
			t.Errorf("schema table %s rowCount = %v, want %d", name, tm["rowCount"], want)
		}
	}
	for _, raw := range arr(t, schema["presets"]) {
		pm := obj(t, raw)
		res := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/query",
			fmt.Sprintf(`{"sql":%q}`, text(t, pm["sql"]))), "preset query "+text(t, pm["id"])).JSON
		if len(arr(t, res["columns"])) == 0 {
			t.Errorf("preset %s returned no columns", pm["id"])
		}
	}

	q := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/query",
		`{"sql":"SELECT COUNT(*) AS n FROM day_results"}`), "sql query").JSON
	if int(num(t, q["rowCount"])) != 1 || num(t, arr(t, q["rows"])[0].([]any)[0]) != 40 {
		t.Fatalf("sql query = %#v", q)
	}
	q2 := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/query",
		`{"sql":"SELECT COUNT(*) AS n FROM onehz"}`), "sql query onehz").JSON
	if num(t, arr(t, q2["rows"])[0].([]any)[0]) != 120 {
		t.Fatalf("sql onehz query = %#v", q2)
	}
	for _, bypass := range []string{
		`SELECT * FROM read_text('/proc/self/environ')`,
		`SELECT * FROM read_csv('x.csv')`,
		`SELECT * FROM read_parquet('/tmp/x.parquet')`,
		`SELECT * FROM glob('/tmp/*')`,
		`SELECT * FROM read_text('http://evil.example/x')`,
		`SELECT * FROM duckdb_secrets()`,
		`DROP TABLE onehz`,
	} {
		body, _ := json.Marshal(map[string]string{"sql": bypass})
		r := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/query", string(body))
		if r.Status != http.StatusBadRequest {
			t.Errorf("bypass %q status = %d body=%s", bypass, r.Status, r.Body)
		}
		if r.JSON["error"] == nil || !strings.Contains(text(t, r.JSON["error"]), "sql rejected") {
			t.Errorf("bypass %q error = %v", bypass, r.JSON["error"])
		}
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/query", `{"sql":""}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("empty sql status = %d", bad.Status)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/query", `{`); bad.Status != http.StatusBadRequest {
		t.Fatalf("bad sql JSON status = %d", bad.Status)
	}

	exportSQL := `SELECT date, readiness FROM daily_metrics ORDER BY date LIMIT 5`
	body, _ := json.Marshal(map[string]string{"sql": exportSQL})
	csvExp := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/export?format=csv", string(body)), "csv export")
	if !strings.Contains(csvExp.Header.Get("Content-Type"), "text/csv") ||
		!strings.Contains(csvExp.Header.Get("Content-Disposition"), ".csv") {
		t.Fatalf("csv export headers = %v", csvExp.Header)
	}
	lines := strings.Split(strings.TrimSpace(string(csvExp.Body)), "\n")
	if len(lines) != 6 || !strings.HasPrefix(lines[0], "date,readiness") || !strings.HasPrefix(lines[1], "2026-01-01,") {
		t.Fatalf("csv export body = %q", string(csvExp.Body))
	}
	pqExp := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/export?format=parquet", string(body)), "parquet export")
	if len(pqExp.Body) < 8 || string(pqExp.Body[:4]) != "PAR1" || string(pqExp.Body[len(pqExp.Body)-4:]) != "PAR1" ||
		!strings.Contains(pqExp.Header.Get("Content-Disposition"), ".parquet") {
		t.Fatalf("parquet export status len=%d header=%v", len(pqExp.Body), pqExp.Header)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/export?format=xml", string(body)); bad.Status != http.StatusBadRequest {
		t.Fatalf("bad export format status = %d", bad.Status)
	}
	blockedBody, _ := json.Marshal(map[string]string{"sql": `SELECT * FROM read_text('/etc/passwd')`})
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/export?format=csv", string(blockedBody)); bad.Status != http.StatusBadRequest {
		t.Fatalf("blocked export status = %d", bad.Status)
	}

	// --- Static SPA serving and cache headers ---
	asset := mustOK(t, getReq(t, ts.URL, "/assets/app-abc.js"), "static asset")
	if asset.Header.Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Fatalf("asset Cache-Control = %q", asset.Header.Get("Cache-Control"))
	}
	if !strings.Contains(string(asset.Body), "console.log") {
		t.Fatalf("asset body = %q", asset.Body)
	}
	index := mustOK(t, getReq(t, ts.URL, "/index.html"), "index.html")
	if index.Header.Get("Cache-Control") != "no-cache" || !strings.Contains(string(index.Body), "SPA-INDEX-MARKER") {
		t.Fatalf("index.html headers=%v body=%q", index.Header, index.Body)
	}
	spaRoute := mustOK(t, getReq(t, ts.URL, "/dashboard"), "SPA fallback")
	if spaRoute.Header.Get("Cache-Control") != "no-cache" || !strings.Contains(string(spaRoute.Body), "SPA-INDEX-MARKER") {
		t.Fatalf("SPA fallback headers=%v body=%q", spaRoute.Header, spaRoute.Body)
	}
	if nf := getReq(t, ts.URL, "/api/v1/does-not-exist"); nf.Status != http.StatusNotFound {
		t.Fatalf("unknown API route status = %d", nf.Status)
	}

	// --- CORS ---
	corsReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/v1/health", nil)
	corsReq.Header.Set("Origin", "http://localhost:5173")
	corsResp, err := http.DefaultClient.Do(corsReq)
	if err != nil {
		t.Fatal(err)
	}
	corsResp.Body.Close()
	if corsResp.StatusCode != http.StatusOK ||
		corsResp.Header.Get("Access-Control-Allow-Origin") != "http://localhost:5173" ||
		!strings.Contains(corsResp.Header.Get("Vary"), "Origin") {
		t.Fatalf("CORS allowed response status=%d headers=%v", corsResp.StatusCode, corsResp.Header)
	}
	evilReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/v1/health", nil)
	evilReq.Header.Set("Origin", "https://evil.example")
	evilResp, err := http.DefaultClient.Do(evilReq)
	if err != nil {
		t.Fatal(err)
	}
	evilResp.Body.Close()
	if evilResp.StatusCode != http.StatusOK || evilResp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("CORS evil response status=%d headers=%v", evilResp.StatusCode, evilResp.Header)
	}

	// --- Auth middleware with and without AUTH_TOKEN ---
	srv.AuthToken = "secret-token"
	healthAuth := mustOK(t, getReq(t, ts.URL, "/api/v1/health"), "health with auth").JSON
	if healthAuth["authRequired"] != true || healthAuth["ok"] != true {
		t.Fatalf("health with auth = %#v", healthAuth)
	}
	unauth := getReq(t, ts.URL, "/api/v1/status")
	if unauth.Status != http.StatusUnauthorized || unauth.Header.Get("WWW-Authenticate") != "Bearer" ||
		unauth.JSON["error"] != "unauthorized" {
		t.Fatalf("unauthenticated status = %d headers=%v body=%s", unauth.Status, unauth.Header, unauth.Body)
	}
	wrong := doRequest(t, http.MethodGet, ts.URL+"/api/v1/status", nil, map[string]string{"Authorization": "Bearer nope"})
	if wrong.Status != http.StatusUnauthorized {
		t.Fatalf("wrong bearer status = %d", wrong.Status)
	}
	bearer := doRequest(t, http.MethodGet, ts.URL+"/api/v1/status", nil,
		map[string]string{"Authorization": "Bearer secret-token"})
	if bearer.Status != http.StatusOK {
		t.Fatalf("bearer status = %d body=%s", bearer.Status, bearer.Body)
	}
	apiKey := doRequest(t, http.MethodGet, ts.URL+"/api/v1/status", nil,
		map[string]string{"X-API-Key": "secret-token"})
	if apiKey.Status != http.StatusOK {
		t.Fatalf("X-API-Key status = %d body=%s", apiKey.Status, apiKey.Body)
	}
	preflight := doRequest(t, http.MethodOptions, ts.URL+"/api/v1/status", nil,
		map[string]string{"Origin": "http://localhost:5173"})
	if preflight.Status != http.StatusNoContent {
		t.Fatalf("OPTIONS preflight status = %d", preflight.Status)
	}
	// Health remains accessible without credentials even with auth enabled.
	if h := getReq(t, ts.URL, "/api/v1/health"); h.Status != http.StatusOK {
		t.Fatalf("health with auth no token status = %d", h.Status)
	}
	srv.AuthToken = ""
	// AUTH_TOKEN in the environment is also picked up by api.New.
	t.Setenv("AUTH_TOKEN", "env-token")
	envSrv := api.New(st, eng, ing, watcher, dataDir, staticDir, "env-test")
	envTS := httptest.NewServer(envSrv.Handler())
	defer envTS.Close()
	envHealth := mustOK(t, getReq(t, envTS.URL, "/api/v1/health"), "env-auth health").JSON
	if envHealth["authRequired"] != true || envHealth["hasData"] != true {
		t.Fatalf("env-auth health = %#v", envHealth)
	}
	if r := getReq(t, envTS.URL, "/api/v1/status"); r.Status != http.StatusUnauthorized {
		t.Fatalf("env-auth status without token = %d", r.Status)
	}
	if r := doRequest(t, http.MethodGet, envTS.URL+"/api/v1/status", nil,
		map[string]string{"Authorization": "Bearer env-token"}); r.Status != http.StatusOK {
		t.Fatalf("env-auth status with token = %d", r.Status)
	}
}

func TestRawBandFallbackWithoutRawStreams(t *testing.T) {
	t.Setenv("AUTH_TOKEN", "")
	t.Setenv("CORS_ORIGINS", "")
	dataDir := t.TempDir()
	st, err := store.Open(filepath.Join(dataDir, "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	eng, err := analytics.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer eng.Close()
	ing := ingest.New(dataDir, st, eng)
	srv := api.New(st, eng, ing, ingest.NewWatcher(ing, time.Hour), dataDir, filepath.Join(t.TempDir(), "web"), "test")
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	dbPath := filepath.Join(t.TempDir(), "band-only.db")
	createBandOnlyExport(t, dbPath)
	data, err := os.ReadFile(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	up, run := uploadExport(t, ts.URL, "band-only.db", data, "")
	if up.Status != http.StatusOK || run["status"] != "done" || run["duplicate"] != false {
		t.Fatalf("band-only upload status=%d body=%s", up.Status, up.Body)
	}
	stats := obj(t, run["stats"])
	if int(num(t, stats["oneHzRows"])) != 0 || int(num(t, stats["rrRows"])) != 0 ||
		int(num(t, stats["daysUpserted"])) != 0 {
		t.Fatalf("band-only upload stats = %#v", stats)
	}

	health := mustOK(t, getReq(t, ts.URL, "/api/v1/health"), "band-only health").JSON
	if health["hasData"] != true {
		t.Fatalf("band-only health = %#v", health)
	}
	ranges := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/ranges"), "band-only ranges").JSON
	if ranges["hasRaw"] != false || int(num(t, ranges["totalOneHzRows"])) != 0 ||
		int(num(t, ranges["totalRrRows"])) != 0 || len(arr(t, ranges["availableDays"])) != 0 {
		t.Fatalf("band-only ranges = %#v", ranges)
	}
	// Without from/to and with no 1 Hz/RR range, /raw/band falls back to
	// BandTsRange so battery, events and raw frames are still served.
	band := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/band"), "band-only raw band").JSON
	battery := arr(t, band["battery"])
	events := arr(t, band["events"])
	if len(battery) != 2 || len(events) != 2 {
		t.Fatalf("band fallback battery=%d events=%d (%#v)", len(battery), len(events), band)
	}
	if num(t, obj(t, battery[0])["pct"]) != 91.5 || num(t, obj(t, battery[1])["pct"]) != 90.0 {
		t.Fatalf("band fallback battery = %#v", battery)
	}
	if obj(t, events[0])["name"] != "wake" || obj(t, events[1])["name"] != "sleep" {
		t.Fatalf("band fallback events = %#v", events)
	}
	rawArchive := obj(t, band["rawArchiveSummary"])
	if int(num(t, rawArchive["count"])) != 2 || num(t, obj(t, rawArchive["reasons"])["retry"]) != 2 {
		t.Fatalf("band fallback rawArchiveSummary = %#v", rawArchive)
	}
	// Empty raw series/RR are still well-formed when no raw streams exist.
	series := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/series"), "band-only raw series").JSON
	if series["mode"] != "raw" || int(num(t, series["totalRows"])) != 0 || len(arr(t, series["ts"])) != 0 {
		t.Fatalf("band-only raw series = %#v", series)
	}
	rr := mustOK(t, getReq(t, ts.URL, "/api/v1/raw/rr"), "band-only raw rr").JSON
	if rr["mode"] != "beats" || len(arr(t, rr["ts"])) != 0 || num(t, obj(t, rr["stats"])["count"]) != 0 {
		t.Fatalf("band-only raw rr = %#v", rr)
	}
}
