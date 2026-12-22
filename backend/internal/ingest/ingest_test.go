package ingest

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/codec"
	"openstrap-local/internal/store"

	_ "modernc.org/sqlite"
)

const syntheticBaseMs = int64(1767614400000) // 2026-01-05T12:00:00Z

type syntheticOpts struct {
	BaseTsMs           int64
	OneHzCount         int
	RRCount            int
	SkipArchive        bool
	SkipCorruptArchive bool
	SkipSessions       bool
}

// createSyntheticExportDB writes a small, schema-resilient OpenStrap Edge
// export into path. It contains live 1 Hz / RR rows, a valid OSA1 archive
// bucket, a deliberately corrupted archive bucket, daily payloads with a
// custom series_codec curve, sessions, band battery/events and raw frames.
func createSyntheticExportDB(t *testing.T, path string, opts syntheticOpts) {
	t.Helper()
	if opts.BaseTsMs == 0 {
		opts.BaseTsMs = syntheticBaseMs
	}
	if opts.OneHzCount == 0 {
		opts.OneHzCount = 90
	}
	if opts.RRCount == 0 {
		opts.RRCount = 30
	}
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
		`CREATE TABLE journal (id TEXT, note TEXT)`,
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
	baseMs := opts.BaseTsMs
	baseSec := baseMs / 1000
	utcDay := baseMs / 86400000
	date1 := time.UnixMilli(baseMs).UTC().Format("2006-01-02")
	date2 := time.UnixMilli(baseMs + 86400000).UTC().Format("2006-01-02")

	payload1 := `{"date":"` + date1 + `","device_family":"gen5",` +
		`"scalars":{"readiness":78.5,"custom_scalar":42},` +
		`"sleep":{"window":{"start":100},"accounting":{"tst":420}},` +
		`"series":{` +
		`"hr_curve":{"t0":1000,"dt":60,"v":[70,71,null,73]},` +
		`"custom_future_curve":{"t0":2000,"dt":30,"v":[1,2,3]},` +
		`"zone_timeline":{"t0":1000,"dt":60,"v":[1,2]},` +
		`"hypnogram":[{"start":1000,"end":2000,"stage":"light"}]},` +
		`"activity_curve":{"t0":10,"dt":60,"v":[5,6]}}`
	payload2 := `{"date":"` + date2 + `","device_family":"gen4","scalars":{"readiness":60.5},` +
		`"series":{"resp_day":{"t0":0,"dt":30,"v":[12,13]}}}`

	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(q, args...); err != nil {
			tx.Rollback()
			t.Fatalf("insert %q: %v", q, err)
		}
	}
	mustExec(`INSERT INTO day_result VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		date1, 141, payload1, `{"window":1}`, baseSec, 1, 0, 0, 0, 52.5, 63.25, 78.5, "")
	mustExec(`INSERT INTO day_result VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		date2, 141, payload2, `{}`, baseSec+86400, 1, 0, 0, 1, 55.0, 58.0, 60.5, "")
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date1, "readiness", 78.5)
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date1, "rmssd", 63.25)
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date1, "rhr", 52.5)
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date1, "tst_min", 420.0)
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date1, "custom_metric", 1.5)
	mustExec(`INSERT INTO metric_series_version VALUES (?,?,?,?,?,?)`, date1, 141, "band_v2", "gen5_v2", "dev-1", "ph")
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date2, "readiness", 60.5)
	mustExec(`INSERT INTO metric_series VALUES (?,?,?)`, date2, "rmssd", nil)

	if !opts.SkipSessions {
		mustExec(`INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			"sess-1", baseSec, baseSec+1800, "run", "recorded", 500.5, 11.5, 181.5, 42.5,
			`{"z1":10.5}`, 5000, 22.5, "band", 0, "gen5", 1, 142.25, 54.5, 0, 7.5)
	}

	onehzStmt, err := tx.Prepare(`INSERT INTO decoded_onehz
		(device_id, ts_ms, rec_ts, counter, hr, skin_temp_c, dyn_accel_g, signal_quality_logvar,
		 band_sleep_state, step_count, device_family, source)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < opts.OneHzCount; i++ {
		ts := baseMs + int64(i)*1000
		if _, err := onehzStmt.Exec("dev-1", ts, baseSec+int64(i), i, 60+i%20,
			33+float64(i%10)/10.0, 0.1, -3.0, int64(i%3), 100+i, "gen5", "band"); err != nil {
			onehzStmt.Close()
			t.Fatal(err)
		}
	}
	onehzStmt.Close()

	rrStmt, err := tx.Prepare(`INSERT INTO decoded_rr
		(device_id, ts_ms, rec_ts, beat_index, rr_ts_ms, rr_ms, device_family, source, beat_ts_ms)
		VALUES (?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < opts.RRCount; i++ {
		ts := baseMs + int64(i)*1000
		rrVal := int64(800 + ((i%7)-3)*25)
		if _, err := rrStmt.Exec("dev-1", ts, baseSec+int64(i), i, ts+rrVal, rrVal, "gen5", "band", ts); err != nil {
			rrStmt.Close()
			t.Fatal(err)
		}
	}
	rrStmt.Close()

	if !opts.SkipArchive {
		archiveDay := utcDay + 1
		archiveBaseSec := archiveDay*86400 + 12*3600
		archiveBaseMs := archiveBaseSec * 1000
		var onehzRows []map[string]any
		for i := 0; i < 4; i++ {
			onehzRows = append(onehzRows, map[string]any{
				"ts_ms": archiveBaseMs + int64(i)*1000, "rec_ts": archiveBaseSec + int64(i),
				"device_id": "dev-arch", "hr": int64(70 + i), "skin_temp_c": 34.0 + float64(i)/10.0,
				"source": "band", "device_family": "gen5",
			})
		}
		onehzTbl := testTable(t,
			[]string{"ts_ms", "rec_ts", "device_id", "hr", "skin_temp_c", "source", "device_family"},
			onehzRows)
		var rrRows []map[string]any
		for i := 0; i < 2; i++ {
			rrRows = append(rrRows, map[string]any{
				"ts_ms": archiveBaseMs + int64(i)*1000, "rec_ts": archiveBaseSec + int64(i),
				"device_id": "dev-arch", "beat_index": int64(i), "rr_ms": int64(810 + i*10),
				"rr_ts_ms": archiveBaseMs + int64(i)*1000 + int64(810+i*10),
				"source":   "band", "device_family": "gen5",
			})
		}
		rrTbl := testTable(t,
			[]string{"ts_ms", "rec_ts", "device_id", "beat_index", "rr_ms", "rr_ts_ms", "source", "device_family"},
			rrRows)
		bucket := &codec.Bucket{OneHz: onehzTbl, RR: rrTbl}
		blob, err := codec.EncodeOSA1(bucket)
		if err != nil {
			t.Fatal(err)
		}
		fp := codec.Fingerprint(bucket)
		mustExec(`INSERT INTO substrate_archive VALUES (?,?,?,?,?,?,?,?,?)`,
			"dev-arch", archiveDay, codec.OSA1CodecID, archiveBaseSec, archiveBaseSec+3, 4, 2, int64(fp), blob)
	}
	if !opts.SkipArchive && !opts.SkipCorruptArchive {
		mustExec(`INSERT INTO substrate_archive VALUES (?,?,?,?,?,?,?,?,?)`,
			"dev-bad", utcDay+2, codec.OSA1CodecID, 0, 0, 2, 0, int64(12345), []byte("corrupted osa1 blob"))
	}
	mustExec(`INSERT INTO band_battery VALUES (?,?,?,?,?,?,?,?)`, "dev-1", baseSec, 85.5, 1, 1, 4200, 100, "band")
	mustExec(`INSERT INTO band_battery VALUES (?,?,?,?,?,?,?,?)`, "dev-1", baseSec+60, 80.0, 0, 1, 4180, 99, "band")
	mustExec(`INSERT INTO band_events VALUES (?,?,?,?,?,?,?)`, "dev-1", "aa", 1, "wake", baseSec+10, `{"motion":1}`, baseMs+10000)
	mustExec(`INSERT INTO band_events VALUES (?,?,?,?,?,?,?)`, "dev-1", "ab", 2, "sleep", baseSec+70, `{}`, baseMs+70000)
	mustExec(`INSERT INTO raw_archive_frames VALUES (?,?,?,?,?,?,?,?,?)`,
		"dev-1", []byte("frame-hash-1"), 1, 2, baseSec+20, baseMs+20000, "retry", "deadbeef", []byte{0xde, 0xad})
	mustExec(`INSERT INTO raw_archive_frames VALUES (?,?,?,?,?,?,?,?,?)`,
		"dev-1", []byte("frame-hash-2"), 2, 2, nil, baseMs+30000, "retry", "cafebabe", []byte{0xca, 0xfe})
	mustExec(`INSERT INTO journal VALUES (?,?)`, "j1", "hello")

	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

func testTable(t *testing.T, order []string, rows []map[string]any) *codec.Table {
	t.Helper()
	tbl := &codec.Table{RowCount: len(rows), Columns: map[string]*codec.Column{}, Order: order}
	for _, name := range order {
		vals := make([]any, len(rows))
		for i, row := range rows {
			vals[i] = row[name]
		}
		col, err := codec.ColumnFromValues(vals)
		if err != nil {
			t.Fatalf("ColumnFromValues(%s): %v", name, err)
		}
		tbl.Columns[name] = col
	}
	return tbl
}

type ingestEnv struct {
	dataDir string
	store   *store.Store
	engine  *analytics.Engine
	ing     *Ingester
}

func newIngestEnv(t *testing.T) *ingestEnv {
	t.Helper()
	dataDir := t.TempDir()
	st, err := store.Open(filepath.Join(dataDir, "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	eng, err := analytics.Open(dataDir)
	if err != nil {
		st.Close()
		t.Fatal(err)
	}
	ing := New(dataDir, st, eng)
	t.Cleanup(func() {
		_ = eng.Close()
		_ = st.Close()
	})
	return &ingestEnv{dataDir: dataDir, store: st, engine: eng, ing: ing}
}

func TestIngestRawAndGzipExport(t *testing.T) {
	ctx := context.Background()
	env := newIngestEnv(t)
	exportPath := filepath.Join(t.TempDir(), "export.db")
	createSyntheticExportDB(t, exportPath, syntheticOpts{})
	rawBytes, err := os.ReadFile(exportPath)
	if err != nil {
		t.Fatal(err)
	}

	run, err := env.ing.IngestFile(ctx, exportPath, "export.db", false)
	if err != nil {
		t.Fatalf("IngestFile: %v", err)
	}
	if run.Status != "done" || run.Duplicate || run.Filename != "export.db" {
		t.Fatalf("run = %+v", run)
	}
	if run.Bytes != int64(len(rawBytes)) || run.SchemaVersion != 62 || len(run.SHA256) != 64 {
		t.Fatalf("run metadata = %+v", run)
	}
	wantHash := sha256.Sum256(rawBytes)
	if run.SHA256 != hex.EncodeToString(wantHash[:]) {
		t.Fatalf("sha = %s, want %x", run.SHA256, wantHash)
	}
	st := run.Stats
	if st.DaysUpserted != 2 || st.SessionsUpserted != 1 ||
		st.OneHzRows != 94 || st.RRRows != 32 ||
		st.ArchiveBucketsDecoded != 1 || st.QuarantinedBuckets != 1 {
		t.Fatalf("stats = %+v", st)
	}

	counts, err := env.store.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if counts.Days != 2 || counts.NativeDays != 1 || counts.ImportedDays != 1 ||
		counts.Sessions != 1 || counts.ArchiveBuckets != 1 || counts.BatteryRows != 2 ||
		counts.BandEvents != 2 || counts.RawFrames != 2 || counts.QuarantinedBuckets != 1 {
		t.Fatalf("counts = %+v", counts)
	}
	onehz, rr, _, _, hasRaw, err := env.engine.Counts(ctx)
	if err != nil || !hasRaw || onehz != 94 || rr != 32 {
		t.Fatalf("engine counts onehz=%d rr=%d hasRaw=%v err=%v", onehz, rr, hasRaw, err)
	}

	pts, err := env.store.LoadDayPoints(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(pts) != 2 {
		t.Fatalf("LoadDayPoints len = %d", len(pts))
	}
	if pts[0].Date != "2026-01-05" || pts[0].Source != "band_v2" || pts[0].DeviceFamily != "gen5_v2" ||
		pts[0].Imported || pts[0].AlgoVersion != 141 {
		t.Fatalf("day1 point = %+v", pts[0])
	}
	if got := pts[0].Get("readiness"); got == nil || *got != 78.5 {
		t.Fatalf("day1 readiness = %v", got)
	}
	if got := pts[0].Get("custom_metric"); got == nil || *got != 1.5 {
		t.Fatalf("day1 custom metric = %v", got)
	}
	if pts[1].Date != "2026-01-06" || pts[1].Source != "whoop_export" || pts[1].DeviceFamily != "gen4" || !pts[1].Imported {
		t.Fatalf("day2 fallback point = %+v", pts[1])
	}
	if v, ok := pts[1].Metrics["rmssd"]; !ok || v != nil {
		t.Fatalf("day2 NULL rmssd not preserved: ok=%v v=%v", ok, v)
	}

	// Custom/unknown series_codec curves decode using the generic value key.
	_, payloadJSON, _, _, _, _, _, _, _, found, err := env.store.DayResult(ctx, "2026-01-05")
	if err != nil || !found {
		t.Fatalf("DayResult found=%v err=%v", found, err)
	}
	payload := codec.DecodePayloadJSON(payloadJSON)
	if payload == nil {
		t.Fatal("payload did not decode")
	}
	series := payload["series"].(map[string]any)
	custom, ok := series["custom_future_curve"].([]map[string]any)
	if !ok || len(custom) != 3 || custom[0]["t"] != int64(2000) || custom[2]["t"] != int64(2060) {
		t.Fatalf("custom curve = %#v", series["custom_future_curve"])
	}
	if custom[0]["v"] == nil || custom[2]["v"] == nil {
		t.Fatalf("custom curve values lost: %#v", custom)
	}
	hrCurve := series["hr_curve"].([]map[string]any)
	if len(hrCurve) != 4 || hrCurve[2]["v"] != nil || hrCurve[3]["t"] != int64(1180) {
		t.Fatalf("hr_curve = %#v", hrCurve)
	}
	zone := series["zone_timeline"].([]map[string]any)
	if _, ok := zone[0]["z"]; !ok {
		t.Fatalf("zone_timeline missing z key: %#v", zone[0])
	}

	sessions, _, err := env.store.Sessions(ctx, "", "", "", 0)
	if err != nil || len(sessions) != 1 {
		t.Fatalf("Sessions = %+v, %v", sessions, err)
	}
	if *sessions[0].DurationMin != 42.5 || *sessions[0].MaxHr != 181.5 || *sessions[0].AvgHr != 142.25 {
		t.Fatalf("session fractional metrics lost: %+v", sessions[0])
	}

	snap, err := env.store.LatestSnapshot(ctx)
	if err != nil || snap == nil {
		t.Fatalf("LatestSnapshot = %v, %v", snap, err)
	}
	snapFile := filepath.Join(env.dataDir, "snapshots", run.SHA256+".db.gz")
	if _, err := os.Stat(snapFile); err != nil {
		t.Fatalf("snapshot file missing: %v", err)
	}
	snapBytes, _ := os.ReadFile(snapFile)
	if len(snapBytes) < 2 || snapBytes[0] != 0x1f || snapBytes[1] != 0x8b {
		t.Fatalf("raw upload snapshot is not gzipped: % x", snapBytes[:2])
	}
	if !env.store.SnapshotIngested(ctx, snap.ID) {
		t.Fatal("snapshot not marked ingested")
	}
	rawDays, err := env.store.RawDays(ctx)
	if err != nil {
		t.Fatal(err)
	}
	baseDay := syntheticBaseMs / 86400000
	if rawDays[baseDay].OneHz != 90 || rawDays[baseDay].RR != 30 || rawDays[baseDay].FromArchive {
		t.Fatalf("live raw day = %+v", rawDays[baseDay])
	}
	if rawDays[baseDay+1].OneHz != 4 || rawDays[baseDay+1].RR != 2 || !rawDays[baseDay+1].FromArchive {
		t.Fatalf("archive raw day = %+v", rawDays[baseDay+1])
	}
	domainCounts, err := env.store.DomainCounts(ctx)
	if err != nil || domainCounts["journal"] != 1 {
		t.Fatalf("DomainCounts = %v, %v", domainCounts, err)
	}
	uploads, err := env.store.ListUploads(ctx, 50)
	if err != nil || len(uploads) != 1 || uploads[0].Status != "done" || uploads[0].Error != "" {
		t.Fatalf("uploads = %+v, %v", uploads, err)
	}

	// Gzipped upload: the hash is over the compressed bytes and bytes reflects
	// the uploaded file size.
	gzPath := filepath.Join(t.TempDir(), "export.db.gz")
	var gzBuf bytes.Buffer
	zw := gzip.NewWriter(&gzBuf)
	if _, err := zw.Write(rawBytes); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(gzPath, gzBuf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	runGz, err := env.ing.IngestFile(ctx, gzPath, "export.db.gz", false)
	if err != nil {
		t.Fatalf("IngestFile(gz): %v", err)
	}
	if runGz.Status != "done" || runGz.Duplicate || runGz.Filename != "export.db.gz" {
		t.Fatalf("gzip run = %+v", runGz)
	}
	gzHash := sha256.Sum256(gzBuf.Bytes())
	if runGz.SHA256 != hex.EncodeToString(gzHash[:]) || runGz.Bytes != int64(gzBuf.Len()) {
		t.Fatalf("gzip run hash/bytes = %s/%d", runGz.SHA256, runGz.Bytes)
	}
	if _, err := os.Stat(filepath.Join(env.dataDir, "snapshots", runGz.SHA256+".db.gz")); err != nil {
		t.Fatalf("gzip snapshot file missing: %v", err)
	}
	// Re-ingesting the same logical rows did not inflate day/session/raw counts.
	// The gzip file has its own content hash, hence its own snapshot id, so the
	// corrupted bucket is recorded once per distinct uploaded snapshot.
	counts2, _ := env.store.Counts(ctx)
	if counts2.Days != 2 || counts2.Sessions != 1 || counts2.QuarantinedBuckets != 2 {
		t.Fatalf("counts after gzip ingest = %+v", counts2)
	}
	onehz2, rr2, _, _, _, _ := env.engine.Counts(ctx)
	if onehz2 != 94 || rr2 != 32 {
		t.Fatalf("engine counts after gzip ingest = %d/%d", onehz2, rr2)
	}
}

func TestIngestDuplicateSHAAndForce(t *testing.T) {
	ctx := context.Background()
	env := newIngestEnv(t)
	exportPath := filepath.Join(t.TempDir(), "export.db")
	createSyntheticExportDB(t, exportPath, syntheticOpts{})

	first, err := env.ing.IngestFile(ctx, exportPath, "export.db", false)
	if err != nil || first.Status != "done" || first.Duplicate {
		t.Fatalf("first ingest = %+v, %v", first, err)
	}
	dup, err := env.ing.IngestFile(ctx, exportPath, "copy.db", false)
	if err != nil {
		t.Fatalf("duplicate ingest: %v", err)
	}
	if dup.Status != "duplicate" || !dup.Duplicate || dup.SHA256 != first.SHA256 {
		t.Fatalf("duplicate run = %+v", dup)
	}
	if dup.Stats.DaysUpserted != first.Stats.DaysUpserted || dup.Stats.OneHzRows != first.Stats.OneHzRows ||
		dup.Stats.RRRows != first.Stats.RRRows {
		t.Fatalf("duplicate stats = %+v, want %+v", dup.Stats, first.Stats)
	}
	uploads, _ := env.store.ListUploads(ctx, 50)
	if len(uploads) != 2 {
		t.Fatalf("uploads after duplicate = %d, want 2", len(uploads))
	}

	forced, err := env.ing.IngestFile(ctx, exportPath, "export.db", true)
	if err != nil {
		t.Fatalf("forced ingest: %v", err)
	}
	if forced.Status != "done" || forced.Duplicate || forced.SHA256 != first.SHA256 {
		t.Fatalf("forced run = %+v", forced)
	}
	uploads, _ = env.store.ListUploads(ctx, 50)
	if len(uploads) != 3 {
		t.Fatalf("uploads after force = %d, want 3", len(uploads))
	}
	onehz, rr, _, _, _, err := env.engine.Counts(ctx)
	if err != nil || onehz != 94 || rr != 32 {
		t.Fatalf("engine counts after force = %d/%d (%v)", onehz, rr, err)
	}
	counts, _ := env.store.Counts(ctx)
	if counts.Days != 2 || counts.Sessions != 1 || counts.ArchiveBuckets != 1 {
		t.Fatalf("store counts after force = %+v", counts)
	}
}

func TestIngestRejectsBadMagicAndCorruptFiles(t *testing.T) {
	ctx := context.Background()
	env := newIngestEnv(t)

	bad := filepath.Join(t.TempDir(), "bad.db")
	if err := os.WriteFile(bad, []byte("this is definitely not a sqlite database file"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := env.ing.IngestFile(ctx, bad, "bad.db", false); err == nil {
		t.Fatal("bad magic file was accepted")
	} else if !errors.Is(err, ErrInvalidUpload) || !strings.Contains(err.Error(), "bad magic") {
		t.Fatalf("bad magic error = %v", err)
	}

	// A SQLite database with no tables is also rejected.
	empty := filepath.Join(t.TempDir(), "empty.db")
	edb, err := sql.Open("sqlite", empty)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := edb.Exec(`CREATE TABLE tmp(x); DROP TABLE tmp;`); err != nil {
		edb.Close()
		t.Fatal(err)
	}
	edb.Close()
	if _, err := env.ing.IngestFile(ctx, empty, "empty.db", false); err == nil {
		t.Fatal("table-less SQLite file was accepted")
	} else if !errors.Is(err, ErrInvalidUpload) || !strings.Contains(err.Error(), "no tables") {
		t.Fatalf("empty db error = %v", err)
	}

	// Valid gzip magic followed by corrupt deflate data is rejected.
	corruptGz := filepath.Join(t.TempDir(), "corrupt.db.gz")
	if err := os.WriteFile(corruptGz, []byte{0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff, 0xff}, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := env.ing.IngestFile(ctx, corruptGz, "corrupt.db.gz", false); err == nil {
		t.Fatal("corrupt gzip was accepted")
	} else if !errors.Is(err, ErrInvalidUpload) {
		t.Fatalf("corrupt gzip error = %v, want ErrInvalidUpload", err)
	}

	uploads, err := env.store.ListUploads(ctx, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(uploads) != 0 {
		t.Fatalf("rejected uploads recorded rows: %+v", uploads)
	}
}

func TestIngestFailurePersistsRecordUploadError(t *testing.T) {
	ctx := context.Background()
	env := newIngestEnv(t)
	exportPath := filepath.Join(t.TempDir(), "export.db")
	createSyntheticExportDB(t, exportPath, syntheticOpts{})

	// Force a server-side ingest failure after the upload row has been created.
	if _, err := env.store.DB().Exec(`CREATE TRIGGER fail_sessions BEFORE INSERT ON sessions
		BEGIN SELECT RAISE(ABORT, 'synthetic session failure'); END`); err != nil {
		t.Fatal(err)
	}
	run, err := env.ing.IngestFile(ctx, exportPath, "export.db", false)
	if err == nil {
		t.Fatal("expected ingest to fail")
	}
	if !strings.Contains(err.Error(), "synthetic session failure") {
		t.Fatalf("unexpected ingest error: %v", err)
	}
	if run.Status != "error" || !strings.Contains(run.Error, "synthetic session failure") {
		t.Fatalf("failed run = %+v", run)
	}
	if run.Stats.OneHzRows != 94 || run.Stats.RRRows != 32 {
		t.Fatalf("partial stats = %+v", run.Stats)
	}
	uploads, err := env.store.ListUploads(ctx, 50)
	if err != nil || len(uploads) != 1 {
		t.Fatalf("uploads = %+v, %v", uploads, err)
	}
	if uploads[0].Status != "error" || !strings.Contains(uploads[0].Error, "synthetic session failure") {
		t.Fatalf("persisted upload error = %+v", uploads[0])
	}
}

func TestIngestUploadDiffComputationAndPersistence(t *testing.T) {
	ctx := context.Background()
	env := newIngestEnv(t)
	exportPath := filepath.Join(t.TempDir(), "export.db")
	createSyntheticExportDB(t, exportPath, syntheticOpts{})

	run1, err := env.ing.IngestFile(ctx, exportPath, "export.db", false)
	if err != nil {
		t.Fatalf("first ingest: %v", err)
	}
	if run1.Diff == nil {
		t.Fatal("first ingest returned no diff")
	}
	d1 := run1.Diff
	if d1.PreviousSnapshotID != "" || d1.NewDays != 2 || d1.UpdatedDays != 0 ||
		d1.NewDaysMin != "2026-01-05" || d1.NewDaysMax != "2026-01-06" ||
		d1.NewSessions != 1 || d1.NewOneHzRows != 94 || d1.NewRRRows != 32 ||
		d1.TotalDaysAfter != 2 || d1.TotalSessionsAfter != 1 {
		t.Fatalf("first diff = %+v", d1)
	}
	if d1.NewSeams == nil || len(d1.NewSeams) != 1 || d1.NewSeams[0] != "2026-01-06" {
		t.Fatalf("first diff newSeams = %#v", d1.NewSeams)
	}
	snap1ID := env.store.LatestSnapshotID(ctx)
	if snap1ID == "" {
		t.Fatal("missing latest snapshot id")
	}

	uploads, err := env.store.ListUploads(ctx, 10)
	if err != nil || len(uploads) != 1 || uploads[0].Diff == nil {
		t.Fatalf("uploads after first ingest = %+v, %v", uploads, err)
	}
	if got := uploads[0].Diff; got.NewDays != 2 || got.NewOneHzRows != 94 || got.NewRRRows != 32 ||
		got.NewSeams == nil || len(got.NewSeams) != 1 {
		t.Fatalf("persisted diff = %+v", got)
	}
	latest, err := env.store.LatestUploadWithDiff(ctx)
	if err != nil || latest == nil || latest.UploadID != run1.UploadID || latest.Diff == nil {
		t.Fatalf("LatestUploadWithDiff = %+v, %v", latest, err)
	}

	// Forced re-ingest of the same snapshot: no new days/sessions/rows/seams.
	forced, err := env.ing.IngestFile(ctx, exportPath, "export.db", true)
	if err != nil {
		t.Fatalf("forced ingest: %v", err)
	}
	if forced.Diff == nil {
		t.Fatal("forced ingest returned no diff")
	}
	df := forced.Diff
	if df.PreviousSnapshotID != snap1ID || df.NewDays != 0 || df.UpdatedDays != 2 ||
		df.NewDaysMin != "" || df.NewDaysMax != "" || df.NewSessions != 0 ||
		df.NewOneHzRows != 0 || df.NewRRRows != 0 || df.TotalDaysAfter != 2 || df.TotalSessionsAfter != 1 {
		t.Fatalf("forced diff = %+v", df)
	}
	if df.NewSeams == nil || len(df.NewSeams) != 0 {
		t.Fatalf("forced diff newSeams = %#v, want empty non-nil", df.NewSeams)
	}

	// A second distinct snapshot two days later adds new days and raw rows.
	export2 := filepath.Join(t.TempDir(), "export2.db")
	createSyntheticExportDB(t, export2, syntheticOpts{BaseTsMs: syntheticBaseMs + 2*86400000})
	run2, err := env.ing.IngestFile(ctx, export2, "export2.db", false)
	if err != nil {
		t.Fatalf("second ingest: %v", err)
	}
	if run2.Diff == nil {
		t.Fatal("second ingest returned no diff")
	}
	d2 := run2.Diff
	if d2.PreviousSnapshotID != snap1ID || d2.NewDays != 2 || d2.UpdatedDays != 0 ||
		d2.NewDaysMin != "2026-01-07" || d2.NewDaysMax != "2026-01-08" ||
		d2.NewSessions != 0 || d2.NewOneHzRows != 94 || d2.NewRRRows != 32 ||
		d2.TotalDaysAfter != 4 || d2.TotalSessionsAfter != 1 {
		t.Fatalf("second diff = %+v", d2)
	}
	if len(d2.NewSeams) != 2 || d2.NewSeams[0] != "2026-01-07" || d2.NewSeams[1] != "2026-01-08" {
		t.Fatalf("second diff newSeams = %#v", d2.NewSeams)
	}
	latest, err = env.store.LatestUploadWithDiff(ctx)
	if err != nil || latest == nil || latest.UploadID != run2.UploadID || latest.Diff == nil ||
		latest.Diff.NewDays != 2 || latest.Diff.TotalDaysAfter != 4 {
		t.Fatalf("latest upload diff after second ingest = %+v, %v", latest, err)
	}
}

func TestWatcherSettleAndArchive(t *testing.T) {
	ctx := context.Background()
	env := newIngestEnv(t)
	if err := env.ing.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	inbox := env.ing.InboxPath()
	dbPath := filepath.Join(inbox, "export.db")
	createSyntheticExportDB(t, dbPath, syntheticOpts{})
	orig, err := os.ReadFile(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	watcher := NewWatcher(env.ing, time.Hour)

	// First scan only records the file's size/mtime; nothing is ingested yet.
	scanned, runs, err := watcher.ScanInbox(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if scanned != 1 || len(runs) != 0 {
		t.Fatalf("first scan scanned=%d runs=%d, want 1/0", scanned, len(runs))
	}
	if _, err := os.Stat(dbPath); err != nil {
		t.Fatalf("settling file disappeared: %v", err)
	}

	// Second scan sees the same mark and ingests, archiving the file.
	scanned, runs, err = watcher.ScanInbox(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if scanned != 1 || len(runs) != 1 || runs[0].Status != "done" {
		t.Fatalf("second scan scanned=%d runs=%+v", scanned, runs)
	}
	if _, err := os.Stat(dbPath); !os.IsNotExist(err) {
		t.Fatalf("processed file still in inbox: %v", err)
	}
	processed := filepath.Join(inbox, "processed", "export.db")
	got, err := os.ReadFile(processed)
	if err != nil || !bytes.Equal(got, orig) {
		t.Fatalf("processed file missing or changed: %v", err)
	}

	// A persistently failing file is moved to inbox/failed after 3 attempts
	// with a .error.txt note.
	badPath := filepath.Join(inbox, "bad.db")
	if err := os.WriteFile(badPath, []byte("not a sqlite database"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Scan 1: mark settled.
	if _, runs, err := watcher.ScanInbox(ctx); err != nil || len(runs) != 0 {
		t.Fatalf("settle bad scan runs=%+v err=%v", runs, err)
	}
	for attempt := 1; attempt <= 2; attempt++ {
		if _, runs, err := watcher.ScanInbox(ctx); err != nil || len(runs) != 0 {
			t.Fatalf("failure attempt %d runs=%+v err=%v", attempt, runs, err)
		}
		if _, err := os.Stat(badPath); err != nil {
			t.Fatalf("bad file moved too early on attempt %d: %v", attempt, err)
		}
	}
	// Third failure triggers the move.
	if _, runs, err := watcher.ScanInbox(ctx); err != nil || len(runs) != 0 {
		t.Fatalf("failure attempt 3 runs=%+v err=%v", runs, err)
	}
	if _, err := os.Stat(badPath); !os.IsNotExist(err) {
		t.Fatalf("bad file still in inbox after 3 failures: %v", err)
	}
	failedPath := filepath.Join(inbox, "failed", "bad.db")
	if _, err := os.Stat(failedPath); err != nil {
		t.Fatalf("failed file missing: %v", err)
	}
	note, err := os.ReadFile(failedPath + ".error.txt")
	if err != nil {
		t.Fatalf("error note missing: %v", err)
	}
	if !strings.Contains(string(note), "bad magic") || !strings.Contains(string(note), "bad.db") {
		t.Fatalf("error note = %q", string(note))
	}
}
