package store

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"

	"openstrap-local/internal/model"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	path := filepath.Join(t.TempDir(), "meta.sqlite")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open(%s): %v", path, err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func f64(v float64) *float64 { return &v }
func i64(v int64) *int64     { return &v }

func TestSchemaInitializationAndIdempotentReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "meta.sqlite")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	var version string
	if err := s.DB().QueryRow(`SELECT value FROM schema_meta WHERE key='schema_version'`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprint(metaSchemaVersion); version != want {
		t.Fatalf("schema_version = %q, want %q", version, want)
	}
	var journalMode string
	if err := s.DB().QueryRow(`PRAGMA journal_mode`).Scan(&journalMode); err != nil {
		t.Fatal(err)
	}
	if journalMode != "wal" {
		t.Fatalf("journal_mode = %q, want wal", journalMode)
	}
	ctx := context.Background()
	if err := s.UpsertMetric(ctx, "2026-01-01", "readiness", f64(70)); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("re-open: %v", err)
	}
	defer s2.Close()
	var n int
	if err := s2.DB().QueryRow(`SELECT COUNT(*) FROM metric_series WHERE date='2026-01-01' AND key='readiness'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("metric_series rows after reopen = %d, want 1", n)
	}
	if err := s2.DB().QueryRow(`SELECT value FROM schema_meta WHERE key='schema_version'`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprint(metaSchemaVersion); version != want {
		t.Fatalf("schema_version after reopen = %q, want %q", version, want)
	}
}

func TestDayResultFinalizedAndFallbackProvenance(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)

	// No metric_versions row: provenance falls back to day_results source/device_family.
	if err := s.UpsertDayResult(ctx, "2026-01-02", 1, `{"v":1}`, `{}`, 100, false, false, false, false,
		f64(52), f64(61), f64(71), "band", "gen5"); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertMetric(ctx, "2026-01-02", "readiness", f64(71)); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertMetric(ctx, "2026-01-02", "rmssd", nil); err != nil {
		t.Fatal(err)
	}

	// Unfinalized rows can be updated.
	if err := s.UpsertDayResult(ctx, "2026-01-02", 1, `{"v":2}`, `{}`, 200, true, false, false, false,
		f64(53), f64(62), f64(72), "band", "gen5"); err != nil {
		t.Fatal(err)
	}
	// Once finalized, updates are ignored.
	if err := s.UpsertDayResult(ctx, "2026-01-02", 1, `{"v":3}`, `{}`, 300, false, false, false, false,
		f64(54), f64(63), f64(73), "other", "other"); err != nil {
		t.Fatal(err)
	}
	algo, payload, _, source, fam, finalized, partial, imported, skipped, found, err := s.DayResult(ctx, "2026-01-02")
	if err != nil {
		t.Fatal(err)
	}
	if !found || algo != 1 || payload != `{"v":2}` || source != "band" || fam != "gen5" ||
		!finalized || partial || imported || skipped {
		t.Fatalf("finalized day result = algo=%d payload=%q source=%q fam=%q finalized=%v found=%v",
			algo, payload, source, fam, finalized, found)
	}

	// Multi algo versions: latest version is selected; provenance comes from metric_versions.
	if err := s.UpsertDayResult(ctx, "2026-01-03", 140, `{"v":140}`, `{}`, 10, true, false, false, true,
		f64(50), f64(55), f64(65), "whoop_export", "gen4"); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertDayResult(ctx, "2026-01-03", 141, `{"v":141}`, `{}`, 20, true, false, false, false,
		f64(51), f64(56), f64(66), "band", "gen5"); err != nil {
		t.Fatal(err)
	}
	algo141 := int64(141)
	if err := s.UpsertMetricVersion(ctx, "2026-01-03", &algo141, "band_v2", "gen5_v2", "devA", "hash"); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertMetric(ctx, "2026-01-03", "readiness", f64(66)); err != nil {
		t.Fatal(err)
	}

	pts, err := s.LoadDayPoints(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(pts) != 2 {
		t.Fatalf("LoadDayPoints len = %d, want 2", len(pts))
	}
	if pts[0].Date != "2026-01-02" || pts[0].Source != "band" || pts[0].DeviceFamily != "gen5" {
		t.Fatalf("fallback provenance = %+v", pts[0])
	}
	if pts[0].Metrics["readiness"] == nil || *pts[0].Metrics["readiness"] != 71 {
		t.Fatalf("readiness = %v", pts[0].Metrics["readiness"])
	}
	if v, ok := pts[0].Metrics["rmssd"]; !ok || v != nil {
		t.Fatalf("NULL metric not preserved as key with nil: ok=%v v=%v", ok, v)
	}
	if pts[1].Date != "2026-01-03" || pts[1].AlgoVersion != 141 || pts[1].Imported ||
		pts[1].Source != "band_v2" || pts[1].DeviceFamily != "gen5_v2" {
		t.Fatalf("latest version point = %+v", pts[1])
	}
	_, payload141, _, _, _, _, _, _, _, found, err := s.DayResult(ctx, "2026-01-03")
	if err != nil || !found || payload141 != `{"v":141}` {
		t.Fatalf("latest DayResult = payload=%q found=%v err=%v", payload141, found, err)
	}
}

func TestSessionsFractionalRoundTrip(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	start := int64(1767574800)
	end := start + 2550
	x := modelSessionForTest(start, &end)
	if err := s.UpsertSession(ctx, x); err != nil {
		t.Fatal(err)
	}

	sessions, dates, err := s.Sessions(ctx, "", "", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(sessions) != 1 || len(dates) != 1 || dates[0] != "2026-01-05" {
		t.Fatalf("Sessions = len=%d dates=%v", len(sessions), dates)
	}
	got := sessions[0]
	if got.DurationMin == nil || *got.DurationMin != 42.5 {
		t.Fatalf("durationMin = %v, want 42.5", got.DurationMin)
	}
	if got.MaxHr == nil || *got.MaxHr != 181.5 {
		t.Fatalf("maxHr = %v, want 181.5", got.MaxHr)
	}
	if got.AvgHr == nil || *got.AvgHr != 142.25 {
		t.Fatalf("avgHr = %v, want 142.25", got.AvgHr)
	}
	if got.Strain == nil || *got.Strain != 11.25 {
		t.Fatalf("strain = %v, want 11.25", got.Strain)
	}
	if got.Calories == nil || *got.Calories != 512.5 {
		t.Fatalf("calories = %v, want 512.5", got.Calories)
	}

	// Filter semantics: local date bounds and case-insensitive type.
	if got, dates, err := s.Sessions(ctx, "2026-01-05", "2026-01-05", "RUN", 0); err != nil || len(got) != 1 || len(dates) != 1 {
		t.Fatalf("filtered Sessions = %v dates=%v err=%v", got, dates, err)
	}
	if got, _, err := s.Sessions(ctx, "2026-01-06", "", "", 0); err != nil || len(got) != 0 {
		t.Fatalf("from filter Sessions = %v err=%v", got, err)
	}
	if got, _, err := s.Sessions(ctx, "", "", "ride", 0); err != nil || len(got) != 0 {
		t.Fatalf("type filter Sessions = %v err=%v", got, err)
	}

	row, err := s.SessionByID(ctx, "sess-frac")
	if err != nil || row == nil {
		t.Fatalf("SessionByID = %v, %v", row, err)
	}
	if row.StartTsMs != start*1000 || row.EndTsMs == nil || *row.EndTsMs != end*1000 {
		t.Fatalf("timestamps = %d / %v", row.StartTsMs, row.EndTsMs)
	}
	if row.DurationMin == nil || *row.DurationMin != 42.5 ||
		row.MaxHr == nil || *row.MaxHr != 181.5 ||
		row.AvgHr == nil || *row.AvgHr != 142.25 {
		t.Fatalf("SessionByID lost precision: %+v", row)
	}
	if row.Date != "2026-01-05" || row.Type != "run" || row.Status != "recorded" || row.Source != "band" {
		t.Fatalf("SessionByID fields = %+v", row)
	}
	missing, err := s.SessionByID(ctx, "nope")
	if err != nil || missing != nil {
		t.Fatalf("SessionByID(missing) = %v, %v", missing, err)
	}
}

func TestCountsUsesLatestAlgoVersion(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	// A: latest algo (2) is native; older algo (1) was imported.
	if err := s.UpsertDayResult(ctx, "2026-02-01", 1, `{}`, `{}`, 0, true, false, false, true, nil, nil, nil, "whoop_export", ""); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertDayResult(ctx, "2026-02-01", 2, `{}`, `{}`, 0, true, false, false, false, nil, nil, nil, "band", ""); err != nil {
		t.Fatal(err)
	}
	// B: only native.
	if err := s.UpsertDayResult(ctx, "2026-02-02", 1, `{}`, `{}`, 0, true, false, false, false, nil, nil, nil, "band", ""); err != nil {
		t.Fatal(err)
	}
	// C: latest algo (2) is imported.
	if err := s.UpsertDayResult(ctx, "2026-02-03", 1, `{}`, `{}`, 0, true, false, false, false, nil, nil, nil, "band", ""); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertDayResult(ctx, "2026-02-03", 2, `{}`, `{}`, 0, true, false, false, true, nil, nil, nil, "whoop_export", ""); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertSession(ctx, modelSessionForTest(1767574800, nil)); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveArchiveBucket(ctx, "snap", "dev", 20458, 1, 1, 10, 20, i64(1), i64(2)); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertBattery(ctx, "dev", 100, f64(80), i64(1), i64(1), nil, nil, "band"); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertBandEvent(ctx, "dev", "aa", 1, "wake", 100, `{}`, 100); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertRawFrame(ctx, "dev", []byte("h"), nil, i64(1), nil, 100, "retry", "ab", []byte{1}); err != nil {
		t.Fatal(err)
	}
	if err := s.AddQuarantine(ctx, "snap", "dev", 20458, 7, 3, "bad"); err != nil {
		t.Fatal(err)
	}

	c, err := s.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if c.Days != 3 || c.NativeDays != 2 || c.ImportedDays != 1 {
		t.Fatalf("day counts = %+v, want days=3 native=2 imported=1", c)
	}
	if c.Sessions != 1 || c.ArchiveBuckets != 1 || c.BatteryRows != 1 || c.BandEvents != 1 ||
		c.RawFrames != 1 || c.QuarantinedBuckets != 1 {
		t.Fatalf("counts = %+v", c)
	}
	versions, err := s.AlgoVersions(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(versions) != 2 || versions[0] != 1 || versions[1] != 2 {
		t.Fatalf("AlgoVersions = %v", versions)
	}
	mn, mx, err := s.DailyDateRange(ctx)
	if err != nil || mn != "2026-02-01" || mx != "2026-02-03" {
		t.Fatalf("DailyDateRange = %q..%q (%v)", mn, mx, err)
	}
}

func TestBandDataAndBandTsRangeNormalization(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	const base = int64(1768000000) // seconds

	// Battery (seconds). The NULL-pct row must be filtered from BandData.
	for _, row := range []struct {
		dev   string
		delta int64
		pct   *float64
	}{
		{"d1", 0, f64(85.5)},
		{"d1", 60, nil},
		{"d1", 120, f64(80)},
		{"d2", 30, f64(90)},
	} {
		if err := s.UpsertBattery(ctx, row.dev, base+row.delta, row.pct, i64(1), i64(1), i64(4200), i64(100), "band"); err != nil {
			t.Fatal(err)
		}
	}
	for _, row := range []struct {
		hex  string
		id   int64
		name string
		dt   int64
	}{
		{"a1", 1, "wake", 10},
		{"a2", 2, "wake", 70},
		{"a3", 3, "sleep", 130},
	} {
		if err := s.UpsertBandEvent(ctx, "d1", row.hex, row.id, row.name, base+row.dt, `{"n":1}`, base+row.dt); err != nil {
			t.Fatal(err)
		}
	}
	// raw frame 1: captured_at in seconds (<1e11) -> normalized to ms.
	if err := s.UpsertRawFrame(ctx, "d1", []byte("h1"), i64(1), i64(2), nil, base+20, "retry", "dead", []byte{1, 2}); err != nil {
		t.Fatal(err)
	}
	// raw frame 2: captured_at already in milliseconds (>=1e11) -> used as-is.
	if err := s.UpsertRawFrame(ctx, "d1", []byte("h2"), i64(2), i64(2), nil, (base+100)*1000, "retry", "beef", []byte{3}); err != nil {
		t.Fatal(err)
	}
	// raw frame 3: rec_ts (seconds) overrides captured_at.
	if err := s.UpsertRawFrame(ctx, "d1", []byte("h3"), i64(3), i64(2), i64(base+200), (base+999)*1000, "timeout", "cafe", []byte{4}); err != nil {
		t.Fatal(err)
	}

	mn, mx, err := s.BandTsRange(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if mn != base*1000 || mx != (base+200)*1000 {
		t.Fatalf("BandTsRange = %d..%d, want %d..%d", mn, mx, base*1000, (base+200)*1000)
	}

	battery, events, counts, total, reasons, err := s.BandData(ctx, base*1000, (base+150)*1000)
	if err != nil {
		t.Fatal(err)
	}
	if len(battery) != 3 {
		t.Fatalf("battery len = %d (%+v)", len(battery), battery)
	}
	if battery[0].TsMs != base*1000 || battery[0].Pct != 85.5 ||
		battery[1].TsMs != (base+30)*1000 || battery[1].Pct != 90 ||
		battery[2].TsMs != (base+120)*1000 || battery[2].Pct != 80 {
		t.Fatalf("battery rows = %+v", battery)
	}
	if len(events) != 3 || events[0].TsMs != (base+10)*1000 || events[2].Name != "sleep" {
		t.Fatalf("events = %+v", events)
	}
	if counts["wake"] != 2 || counts["sleep"] != 1 {
		t.Fatalf("eventCounts = %v", counts)
	}
	if total != 2 || reasons["retry"] != 2 || reasons["timeout"] != 0 {
		t.Fatalf("raw archive summary total=%d reasons=%v", total, reasons)
	}
	if s.CountBandEvents(ctx) != 3 {
		t.Fatalf("CountBandEvents = %d", s.CountBandEvents(ctx))
	}
	pct, ts := s.LatestBattery(ctx)
	if pct == nil || *pct != 80 || ts != (base+120)*1000 {
		t.Fatalf("LatestBattery = %v @ %d", pct, ts)
	}

	// Restricting the window excludes out-of-range rows.
	b2, e2, _, total2, _, err := s.BandData(ctx, (base+100)*1000, (base+150)*1000)
	if err != nil {
		t.Fatal(err)
	}
	if len(b2) != 1 || b2[0].Pct != 80 || b2[0].TsMs != (base+120)*1000 {
		t.Fatalf("restricted battery = %+v", b2)
	}
	if len(e2) != 1 || e2[0].Name != "sleep" {
		t.Fatalf("restricted events = %+v", e2)
	}
	if total2 != 1 {
		t.Fatalf("restricted raw archive total = %d, want 1", total2)
	}
}

func TestAddQuarantineDeduplication(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	if err := s.AddQuarantine(ctx, "snapsha", "dev1", 20458, 111, 10, "first"); err != nil {
		t.Fatal(err)
	}
	if err := s.AddQuarantine(ctx, "snapsha", "dev1", 20458, 222, 20, "duplicate"); err != nil {
		t.Fatal(err)
	}
	if err := s.AddQuarantine(ctx, "snapsha", "dev1", 20459, 333, 5, "next day"); err != nil {
		t.Fatal(err)
	}
	if err := s.AddQuarantine(ctx, "snapsha", "dev2", 20458, 444, 5, "next device"); err != nil {
		t.Fatal(err)
	}
	if err := s.AddQuarantine(ctx, "othersha", "dev1", 20458, 555, 5, "next snapshot"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM decode_quarantine`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 4 {
		t.Fatalf("quarantine rows = %d, want 4", n)
	}
	var errMsg string
	if err := s.DB().QueryRow(`SELECT error FROM decode_quarantine WHERE snapshot_id='snapsha' AND device_id='dev1' AND utc_day=20458`).Scan(&errMsg); err != nil {
		t.Fatal(err)
	}
	if errMsg != "first" {
		t.Fatalf("duplicate replaced original row: error = %q", errMsg)
	}
	c, err := s.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if c.QuarantinedBuckets != 4 {
		t.Fatalf("QuarantinedBuckets = %d, want 4", c.QuarantinedBuckets)
	}
}

func TestUploadsAndRecordUploadError(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)

	snap, dup, err := s.SaveSnapshot(ctx, modelSnapshot("snap-1", "file.db", "sha-1"))
	if err != nil || dup || snap == nil {
		t.Fatalf("SaveSnapshot = %v dup=%v err=%v", snap, dup, err)
	}
	again, dup, err := s.SaveSnapshot(ctx, modelSnapshot("snap-2", "other.db", "sha-1"))
	if err != nil || !dup || again == nil || again.ID != snap.ID {
		t.Fatalf("duplicate SaveSnapshot = %v dup=%v err=%v", again, dup, err)
	}
	if got, err := s.SnapshotBySHA(ctx, "sha-1"); err != nil || got == nil || got.ID != "snap-1" {
		t.Fatalf("SnapshotBySHA = %v, %v", got, err)
	}
	if got, err := s.SnapshotBySHA(ctx, "missing"); err != nil || got != nil {
		t.Fatalf("SnapshotBySHA(missing) = %v, %v", got, err)
	}
	if s.SnapshotIngested(ctx, "snap-1") {
		t.Fatal("snapshot should not be ingested before MarkSnapshotIngested")
	}
	if err := s.MarkSnapshotIngested(ctx, "snap-1", `{"daysUpserted":3}`); err != nil {
		t.Fatal(err)
	}
	if !s.SnapshotIngested(ctx, "snap-1") {
		t.Fatal("snapshot should be marked ingested")
	}
	latest, err := s.LatestSnapshot(ctx)
	if err != nil || latest == nil || latest.ID != "snap-1" || latest.StatsJSON != `{"daysUpserted":3}` || latest.IngestedAt == "" {
		t.Fatalf("LatestSnapshot = %+v, %v", latest, err)
	}

	if err := s.RecordUpload(ctx, uploadRun("up-1", "snap-1", "2026-01-01T00:00:00Z", "processing", false, modelUploadStats(0))); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordUpload(ctx, uploadRun("up-2", "", "2026-01-01T00:00:02Z", "done", true, modelUploadStats(5))); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordUploadError(ctx, "up-1", "boom: bad database"); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordUploadError(ctx, "missing", "ignored"); err != nil {
		t.Fatalf("RecordUploadError for missing row should be a no-op: %v", err)
	}
	runs, err := s.ListUploads(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 2 {
		t.Fatalf("ListUploads len = %d, want 2", len(runs))
	}
	if runs[0].UploadID != "up-2" || !runs[0].Duplicate || runs[0].Stats.DaysUpserted != 5 {
		t.Fatalf("newest upload = %+v", runs[0])
	}
	if runs[1].UploadID != "up-1" || runs[1].Status != "error" || runs[1].Error != "boom: bad database" {
		t.Fatalf("failed upload = %+v", runs[1])
	}
	if err := s.UpdateUploadStats(ctx, "up-1", "done", modelUploadStats(7), false); err != nil {
		t.Fatal(err)
	}
	runs, _ = s.ListUploads(ctx, 0)
	if runs[1].Status != "done" || runs[1].Stats.OneHzRows != 7 || runs[1].Error != "boom: bad database" {
		t.Fatalf("updated upload = %+v", runs[1])
	}
}

func TestAIConfigSavePreserveClearAndClearConfig(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	if c, err := s.LoadAIConfig(ctx); err != nil || c != nil {
		t.Fatalf("LoadAIConfig initial = %+v, %v", c, err)
	}
	if err := s.SaveAIConfig(ctx, AIConfigRecord{Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-a", APIKey: "sk-one"}); err != nil {
		t.Fatal(err)
	}
	load := func() *AIConfigRecord {
		t.Helper()
		c, err := s.LoadAIConfig(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	if c := load(); c == nil || c.Provider != "openai" || c.Model != "gpt-a" || c.APIKey != "sk-one" {
		t.Fatalf("saved config = %+v", c)
	}
	// Empty APIKey preserves the existing key; other fields still update.
	if err := s.SaveAIConfig(ctx, AIConfigRecord{Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-b"}); err != nil {
		t.Fatal(err)
	}
	if c := load(); c.Model != "gpt-b" || c.APIKey != "sk-one" {
		t.Fatalf("key was not preserved: %+v", c)
	}
	// A non-empty key replaces it.
	if err := s.SaveAIConfig(ctx, AIConfigRecord{Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-b", APIKey: "sk-two"}); err != nil {
		t.Fatal(err)
	}
	if c := load(); c.APIKey != "sk-two" {
		t.Fatalf("key was not replaced: %+v", c)
	}
	// ClearAPIKey removes the stored key but keeps the rest of the config.
	if err := s.SaveAIConfig(ctx, AIConfigRecord{Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-c", ClearAPIKey: true}); err != nil {
		t.Fatal(err)
	}
	if c := load(); c == nil || c.APIKey != "" || c.Model != "gpt-c" {
		t.Fatalf("ClearAPIKey config = %+v", c)
	}
	// Explicit key plus ClearAPIKey clears the key.
	if err := s.SaveAIConfig(ctx, AIConfigRecord{Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-c", APIKey: "sk-ignored", ClearAPIKey: true}); err != nil {
		t.Fatal(err)
	}
	if c := load(); c.APIKey != "" {
		t.Fatalf("ClearAPIKey with APIKey set should clear: %+v", c)
	}
	if err := s.SaveAIConfig(ctx, AIConfigRecord{Provider: "openai", BaseURL: "https://api.openai.com/v1", Model: "gpt-d", APIKey: "sk-three"}); err != nil {
		t.Fatal(err)
	}
	if err := s.ClearAIConfig(ctx); err != nil {
		t.Fatal(err)
	}
	if c, err := s.LoadAIConfig(ctx); err != nil || c != nil {
		t.Fatalf("ClearAIConfig left config: %+v, %v", c, err)
	}

	// Reports round trip (used by the HTTP API tests).
	report := modelAIReport("rep-1", "2026-01-01T00:00:00Z")
	if err := s.SaveAIReport(ctx, report); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveAIReport(ctx, modelAIReport("rep-2", "2026-01-02T00:00:00Z")); err != nil {
		t.Fatal(err)
	}
	reports, err := s.ListAIReports(ctx)
	if err != nil || len(reports) != 2 || reports[0].ID != "rep-2" {
		t.Fatalf("ListAIReports = %+v, %v", reports, err)
	}
	ok, err := s.DeleteAIReport(ctx, "rep-1")
	if err != nil || !ok {
		t.Fatalf("DeleteAIReport = %v, %v", ok, err)
	}
	ok, err = s.DeleteAIReport(ctx, "rep-1")
	if err != nil || ok {
		t.Fatalf("DeleteAIReport missing = %v, %v", ok, err)
	}
}

func TestTZOffsetAndDomainRows(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	if got := s.TZOffsetMinutes(ctx); got != 0 {
		t.Fatalf("default TZOffsetMinutes = %d, want 0", got)
	}
	if err := s.UpsertBaseline(ctx, "tz_travel_guard", `{"offset_min":-300}`, 1); err != nil {
		t.Fatal(err)
	}
	if got := s.TZOffsetMinutes(ctx); got != -300 {
		t.Fatalf("TZOffsetMinutes = %d, want -300", got)
	}
	if err := s.UpsertDomainRow(ctx, "journal", "j1", "snap", `{"text":"hi"}`); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertDomainRow(ctx, "journal", "j2", "snap", `{"text":"bye"}`); err != nil {
		t.Fatal(err)
	}
	if err := s.UpsertDomainRow(ctx, "food_entry", "f1", "snap", `{}`); err != nil {
		t.Fatal(err)
	}
	counts, err := s.DomainCounts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if counts["journal"] != 2 || counts["food_entry"] != 1 {
		t.Fatalf("DomainCounts = %v", counts)
	}
	if err := s.UpsertDevice(ctx, "dev", "adapter", "remote", "Band", "gen5", 1, 2, "paired", 1, i64(3), i64(80), i64(4)); err != nil {
		t.Fatal(err)
	}
}

// --- small builders kept local to avoid importing test helpers across packages ---

func modelSessionForTest(start int64, end *int64) model.Session {
	return model.Session{
		ID: "sess-frac", StartTs: start, EndTs: end, Type: "run", Status: "recorded",
		DurationMin: f64(42.5), Strain: f64(11.25), Calories: f64(512.5),
		MaxHr: f64(181.5), AvgHr: f64(142.25), Source: "band", DeviceFamily: "gen5",
		ZoneMinJSON: `{"z1":12.5}`, Steps: i64(5000), HRR: f64(22.5),
		Private: true, EndFabricated: true, CreatedAt: 123, VO2MaxEstimate: f64(55.5), RPE: f64(7.5),
	}
}

func modelSnapshot(id, filename, sha string) model.Snapshot {
	return model.Snapshot{
		ID: id, Filename: filename, SHA256: sha, Bytes: 1234,
		SchemaVersion: 62, Path: "/tmp/" + id + ".db.gz", CreatedAt: "2026-01-01T00:00:00Z",
	}
}

func modelUploadStats(days int) model.UploadStats {
	return model.UploadStats{DaysUpserted: days, OneHzRows: 7, DurationMs: 12}
}

func uploadRun(id, snapID, created, status string, duplicate bool, stats model.UploadStats) model.UploadRun {
	return model.UploadRun{
		UploadID: id, SnapshotID: snapID, Filename: id + ".db", SHA256: "sha-" + id,
		Bytes: 99, SchemaVersion: 62, Duplicate: duplicate, Status: status, Stats: stats, CreatedAt: created,
	}
}

func modelAIReport(id, gen string) model.AIReport {
	return model.AIReport{
		ID: id, Preset: "executive", Provider: "openai", Model: "gpt", WindowDays: 30,
		GeneratedAt: gen, Title: "Title", Summary: "Summary", Markdown: "# Body",
		Tokens: 10, LatencyMs: 5,
	}
}
