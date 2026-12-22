package analytics

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"openstrap-local/internal/model"
	"openstrap-local/internal/sqlguard"
	"openstrap-local/internal/store"
)

func ptrI(v int64) *int64     { return &v }
func ptrF(v float64) *float64 { return &v }

const testBaseMs = int64(1767571200000) // 2026-01-05T00:00:00Z

func openTestEngine(t *testing.T) (*Engine, *store.Store, string) {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	eng, err := Open(dir)
	if err != nil {
		st.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = eng.Close()
		_ = st.Close()
	})
	return eng, st, dir
}

func oneHzRowsForTest(n int) []OneHzRow {
	day := testBaseMs / 86400000
	rows := make([]OneHzRow, 0, n)
	for i := 0; i < n; i++ {
		ts := testBaseMs + int64(i)*1000
		rows = append(rows, OneHzRow{
			DeviceID: "dev1", TsMs: ts, RecTs: testBaseMs/1000 + int64(i),
			Counter: ptrI(int64(i)), Hr: ptrI(int64(60 + i%10)),
			Ax: ptrF(0.1), Ay: ptrF(-0.2), Az: ptrF(0.98),
			SkinTempC: ptrF(33 + float64(i%5)*0.5), DynAccelG: ptrF(0.2),
			SignalQualityLogvar: ptrF(-3.5), BandSleepState: ptrI(1),
			StepCount: ptrI(int64(100 + i)), DeviceFamily: "gen5", Source: "band",
			UTCDay: day,
		})
	}
	return rows
}

var rrTestVals = []int64{800, 860, 820, 2500, 810, 900, 1010, 200, 800, 830}

func rrRowsForTest() []RRRow {
	day := testBaseMs / 86400000
	rows := make([]RRRow, 0, len(rrTestVals))
	for i, v := range rrTestVals {
		ts := testBaseMs + int64(i)*1000
		rows = append(rows, RRRow{
			DeviceID: "dev1", TsMs: ts, RecTs: testBaseMs/1000 + int64(i),
			BeatIndex: int64(i), RRMs: ptrI(v), RRTSMs: ptrI(ts + v),
			DeviceFamily: "gen5", Source: "band", BeatTSMs: ptrI(ts), UTCDay: day,
		})
	}
	return rows
}

func toI64(t *testing.T, v any) int64 {
	t.Helper()
	switch x := v.(type) {
	case int64:
		return x
	case int32:
		return int64(x)
	case int:
		return int64(x)
	case float64:
		return int64(x)
	default:
		t.Fatalf("not an integer: %T %v", v, v)
		return 0
	}
}

func approx(t *testing.T, name string, got, want, tol float64) {
	t.Helper()
	if math.IsNaN(got) || math.Abs(got-want) > tol {
		t.Fatalf("%s = %v, want %v (±%v)", name, got, want, tol)
	}
}

func expectedRRMetrics() (mean, rmssd, sdnn, pnn50 float64) {
	var all []float64
	var validDiff []float64
	for i, v := range rrTestVals {
		all = append(all, float64(v))
		if i == 0 {
			continue
		}
		prev := rrTestVals[i-1]
		if v >= 300 && v <= 2000 && prev >= 300 && prev <= 2000 {
			d := float64(v - prev)
			if math.Abs(d) <= 300 {
				validDiff = append(validDiff, d)
			}
		}
	}
	var sum float64
	for _, v := range all {
		sum += v
	}
	mean = sum / float64(len(all))
	var dsum float64
	for _, d := range validDiff {
		dsum += d * d
	}
	rmssd = math.Sqrt(dsum / float64(len(validDiff)))
	var over50 int
	for _, d := range validDiff {
		if math.Abs(d) > 50 {
			over50++
		}
	}
	pnn50 = 100 * float64(over50) / float64(len(validDiff))
	var inRange []float64
	for _, v := range all {
		if v >= 300 && v <= 2000 {
			inRange = append(inRange, v)
		}
	}
	var s float64
	for _, v := range inRange {
		s += v
	}
	m := s / float64(len(inRange))
	var sq float64
	for _, v := range inRange {
		d := v - m
		sq += d * d
	}
	sdnn = math.Sqrt(sq / float64(len(inRange)-1))
	return
}

func TestParquetWriteMergeRollupAndRawQueries(t *testing.T) {
	ctx := context.Background()
	eng, st, dataDir := openTestEngine(t)
	day := testBaseMs / 86400000
	key := PartitionKey{DeviceID: "dev1", UTCDay: day, Date: "2026-01-05"}

	// --- 1 Hz partition + 1-minute rollup ---
	rows := oneHzRowsForTest(120)
	n, err := eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{key: rows})
	if err != nil || n != 120 {
		t.Fatalf("WriteOneHzPartitions = %d, %v", n, err)
	}
	onehzPath := filepath.Join(dataDir, "parquet", "onehz", "device_id=dev1", "utc_day=2026-01-05", "data.parquet")
	rollupPath := filepath.Join(dataDir, "parquet", "rollups", "one_min", "device_id=dev1", "utc_day=2026-01-05", "data.parquet")
	if _, err := os.Stat(onehzPath); err != nil {
		t.Fatalf("onehz parquet missing: %v", err)
	}
	if _, err := os.Stat(rollupPath); err != nil {
		t.Fatalf("rollup parquet missing: %v", err)
	}
	if eng.ParquetBytes() <= 0 {
		t.Fatal("ParquetBytes should be positive")
	}
	assertRawCounts := func(wantOneHz, wantRR int64) {
		t.Helper()
		o, r, _, _, has, err := eng.Counts(ctx)
		if err != nil || !has || o != wantOneHz || r != wantRR {
			t.Fatalf("Counts = onehz=%d rr=%d has=%v err=%v, want %d/%d", o, r, has, err, wantOneHz, wantRR)
		}
	}
	assertRawCounts(120, 0)

	// Idempotent re-write of the same 1 Hz rows.
	n, err = eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{key: rows})
	if err != nil || n != 120 {
		t.Fatalf("second WriteOneHzPartitions = %d, %v", n, err)
	}
	assertRawCounts(120, 0)
	res, err := eng.Query(ctx, `SELECT COUNT(*) AS n FROM onehz`, 10)
	if err != nil || res.RowCount != 1 || toI64(t, res.Rows[0][0]) != 120 {
		t.Fatalf("onehz count after idempotent write = %+v, %v", res, err)
	}
	roll, err := eng.Query(ctx, `SELECT minute_ts_ms, hr_min, hr_max, hr_count, steps_last, sleep_state_last
		FROM one_min ORDER BY minute_ts_ms`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if roll.RowCount != 2 {
		t.Fatalf("one_min rows = %d, want 2: %+v", roll.RowCount, roll.Rows)
	}
	for i, row := range roll.Rows {
		if toI64(t, row[0]) != testBaseMs+int64(i)*60000 {
			t.Fatalf("minute ts row %d = %v", i, row[0])
		}
		if toI64(t, row[1]) != 60 || toI64(t, row[2]) != 69 || toI64(t, row[3]) != 60 {
			t.Fatalf("rollup hr row %d = %v", i, row)
		}
	}
	if toI64(t, roll.Rows[0][4]) != 159 || toI64(t, roll.Rows[0][5]) != 1 {
		t.Fatalf("first rollup last values = %v", roll.Rows[0])
	}
	if toI64(t, roll.Rows[1][4]) != 219 || toI64(t, roll.Rows[1][5]) != 1 {
		t.Fatalf("second rollup last values = %v", roll.Rows[1])
	}

	// Add one new row in a third minute; the merge keeps the old rows.
	extra := OneHzRow{
		DeviceID: "dev1", TsMs: testBaseMs + 120000, RecTs: testBaseMs/1000 + 120,
		Counter: ptrI(120), Hr: ptrI(99), SkinTempC: ptrF(34.5), DynAccelG: ptrF(0.5),
		SignalQualityLogvar: ptrF(-1.0), BandSleepState: ptrI(2), StepCount: ptrI(500),
		DeviceFamily: "gen5", Source: "band", UTCDay: day,
	}
	if n, err := eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{key: {extra}}); err != nil || n != 1 {
		t.Fatalf("merge write = %d, %v", n, err)
	}
	assertRawCounts(121, 0)
	roll, err = eng.Query(ctx, `SELECT COUNT(*) FROM one_min`, 10)
	if err != nil || toI64(t, roll.Rows[0][0]) != 3 {
		t.Fatalf("one_min count after merge = %+v, %v", roll, err)
	}

	// --- RR partition + idempotence ---
	rrRows := rrRowsForTest()
	n, err = eng.WriteRRPartitions(ctx, map[PartitionKey][]RRRow{key: rrRows})
	if err != nil || n != 10 {
		t.Fatalf("WriteRRPartitions = %d, %v", n, err)
	}
	n, err = eng.WriteRRPartitions(ctx, map[PartitionKey][]RRRow{key: rrRows})
	if err != nil || n != 10 {
		t.Fatalf("second WriteRRPartitions = %d, %v", n, err)
	}
	assertRawCounts(121, 10)
	rrPath := filepath.Join(dataDir, "parquet", "rr", "device_id=dev1", "utc_day=2026-01-05", "data.parquet")
	if _, err := os.Stat(rrPath); err != nil {
		t.Fatalf("rr parquet missing: %v", err)
	}

	// --- RawRanges ---
	if err := st.UpsertRawDay(ctx, day, 121, 10, true); err != nil {
		t.Fatal(err)
	}
	ranges, err := eng.RawRanges(ctx, st)
	if err != nil {
		t.Fatal(err)
	}
	if !ranges.HasRaw || ranges.TotalOneHzRows != 121 || ranges.TotalRRRows != 10 ||
		ranges.MinTsMs != testBaseMs || ranges.MaxTsMs != testBaseMs+120000 {
		t.Fatalf("RawRanges = %+v", ranges)
	}
	if len(ranges.Devices) != 1 || ranges.Devices[0] != "dev1" {
		t.Fatalf("Devices = %v", ranges.Devices)
	}
	if len(ranges.AvailableDays) != 1 {
		t.Fatalf("AvailableDays = %+v", ranges.AvailableDays)
	}
	av := ranges.AvailableDays[0]
	if av.UTCDay != day || av.Date != "2026-01-05" || av.OneHzRows != 121 || av.RRRows != 10 || !av.FromArchive {
		t.Fatalf("available day = %+v", av)
	}

	// --- HasOneHzOverlap ---
	for _, tc := range []struct {
		name     string
		from, to int64
		want     bool
	}{
		{"inside", testBaseMs + 1000, testBaseMs + 2000, true},
		{"reversed", testBaseMs + 2000, testBaseMs + 1000, true},
		{"before", testBaseMs - 10000, testBaseMs - 1, false},
		{"after", testBaseMs + 200000, testBaseMs + 300000, false},
	} {
		got, err := eng.HasOneHzOverlap(ctx, tc.from, tc.to)
		if err != nil || got != tc.want {
			t.Errorf("HasOneHzOverlap(%s) = %v, %v, want %v", tc.name, got, err, tc.want)
		}
	}

	// --- RawSeries: raw mode ---
	series, err := eng.RawSeries(ctx, testBaseMs, testBaseMs+120000, nil, []string{"hr", "skin_temp_c"}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if series.Mode != "raw" || series.TotalRows != 121 || len(series.Ts) != 121 || series.BucketMs != 0 {
		t.Fatalf("raw series = mode=%s total=%d ts=%d bucket=%d", series.Mode, series.TotalRows, len(series.Ts), series.BucketMs)
	}
	if series.Ts[0] != testBaseMs || series.Ts[120] != testBaseMs+120000 {
		t.Fatalf("raw series ts endpoints = %d..%d", series.Ts[0], series.Ts[120])
	}
	if len(series.Raw["hr"]) != 121 || len(series.Raw["skin_temp_c"]) != 121 {
		t.Fatalf("raw arrays = hr:%d skin:%d", len(series.Raw["hr"]), len(series.Raw["skin_temp_c"]))
	}
	hrStats := series.Stats["hr"]
	if hrStats == nil || hrStats.NonNullCount != 121 || hrStats.Min == nil || *hrStats.Min != 60 ||
		hrStats.Max == nil || *hrStats.Max != 99 || hrStats.Mean == nil || hrStats.P50 == nil || hrStats.P95 == nil {
		t.Fatalf("hr stats = %+v", hrStats)
	}
	if series.Stats["skin_temp_c"] == nil || series.Stats["skin_temp_c"].NonNullCount != 121 {
		t.Fatalf("skin_temp stats = %+v", series.Stats["skin_temp_c"])
	}

	// RawSeries bucket/device filters.
	filtered, err := eng.RawSeries(ctx, testBaseMs, testBaseMs+120000, strPtr("dev1"), []string{"hr"}, 4000)
	if err != nil || filtered.TotalRows != 121 {
		t.Fatalf("device-filtered RawSeries = %+v, %v", filtered, err)
	}
	none, err := eng.RawSeries(ctx, testBaseMs, testBaseMs+120000, strPtr("other"), []string{"hr"}, 4000)
	if err != nil || none.TotalRows != 0 || len(none.Ts) != 0 {
		t.Fatalf("unknown-device RawSeries = %+v, %v", none, err)
	}

	// --- RawSeries: bucketed mode ---
	bucketed, err := eng.RawSeries(ctx, testBaseMs, testBaseMs+120000, nil, []string{"hr", "skin_temp_c"}, 5)
	if err != nil {
		t.Fatal(err)
	}
	if bucketed.Mode != "bucketed" || bucketed.BucketMs != 30000 || len(bucketed.Ts) != 5 {
		t.Fatalf("bucketed series = mode=%s bucket=%d ts=%d", bucketed.Mode, bucketed.BucketMs, len(bucketed.Ts))
	}
	if len(bucketed.Raw) != 0 || bucketed.Buckets == nil {
		t.Fatalf("bucketed payload raw=%v buckets=%v", bucketed.Raw, bucketed.Buckets)
	}
	hb := bucketed.Buckets["hr"]
	if hb == nil || len(hb.Count) != 5 || len(hb.Min) != 5 || len(hb.Max) != 5 || len(hb.Mean) != 5 {
		t.Fatalf("hr buckets = %+v", hb)
	}
	var totalCount int64
	for _, c := range hb.Count {
		totalCount += c
	}
	if totalCount != 121 || hb.Count[0] != 30 || hb.Count[4] != 1 {
		t.Fatalf("hr bucket counts = %v (sum %d)", hb.Count, totalCount)
	}
	if bucketed.Stats["hr"].NonNullCount != 121 {
		t.Fatalf("bucketed hr stats = %+v", bucketed.Stats["hr"])
	}
	if _, err := eng.RawSeries(ctx, 0, 1, nil, []string{"not_a_field"}, 0); err == nil {
		t.Fatal("unknown field should be rejected")
	}

	// --- RawRR: beats mode ---
	rrRes, err := eng.RawRR(ctx, testBaseMs, testBaseMs+9000, nil, 4000)
	if err != nil {
		t.Fatal(err)
	}
	if rrRes.Mode != "beats" || len(rrRes.Ts) != 10 || len(rrRes.RRMs) != 10 || rrRes.Buckets != nil {
		t.Fatalf("RawRR beats = mode=%s ts=%d rr=%d buckets=%v", rrRes.Mode, len(rrRes.Ts), len(rrRes.RRMs), rrRes.Buckets)
	}
	if got := toI64(t, rrRes.RRMs[0]); got != 800 {
		t.Fatalf("first rr = %v", rrRes.RRMs[0])
	}
	wantMean, wantRmssd, wantSdnn, wantPnn := expectedRRMetrics()
	stt := rrRes.Stats
	if stt == nil || stt.Count != 10 || stt.MeanRrMs == nil || stt.RmssdMs == nil || stt.SdnnMs == nil ||
		stt.Pnn50Pct == nil || stt.MinRrMs == nil || stt.MaxRrMs == nil {
		t.Fatalf("RR stats = %+v", stt)
	}
	approx(t, "mean", *stt.MeanRrMs, wantMean, 1e-9)
	approx(t, "rmssd", *stt.RmssdMs, wantRmssd, 1e-6)
	approx(t, "sdnn", *stt.SdnnMs, wantSdnn, 1e-6)
	approx(t, "pnn50", *stt.Pnn50Pct, wantPnn, 1e-6)
	if *stt.MinRrMs != 200 || *stt.MaxRrMs != 2500 {
		t.Fatalf("min/max rr = %v/%v", *stt.MinRrMs, *stt.MaxRrMs)
	}
	// The out-of-range artifacts (2500, 200) and the large jump are excluded
	// from RMSSD/PNN50 by the SQL artifact filter.
	if *stt.RmssdMs > 100 {
		t.Fatalf("artifact-contaminated RMSSD = %v", *stt.RmssdMs)
	}

	// --- RawRR: bucketed mode ---
	rrBuck, err := eng.RawRR(ctx, testBaseMs, testBaseMs+9000, nil, 3)
	if err != nil {
		t.Fatal(err)
	}
	if rrBuck.Mode != "bucketed" || rrBuck.BucketMs != 5000 || len(rrBuck.Ts) != 2 || rrBuck.Buckets == nil {
		t.Fatalf("RawRR bucketed = mode=%s bucket=%d ts=%d buckets=%v",
			rrBuck.Mode, rrBuck.BucketMs, len(rrBuck.Ts), rrBuck.Buckets)
	}
	if len(rrBuck.Buckets.Count) != 2 || rrBuck.Buckets.Count[0] != 5 || rrBuck.Buckets.Count[1] != 5 {
		t.Fatalf("RR bucket counts = %v", rrBuck.Buckets.Count)
	}
	if rrBuck.Buckets.P05[0] == nil || rrBuck.Buckets.P50[0] == nil || rrBuck.Buckets.P95[0] == nil {
		t.Fatalf("RR bucket quantiles missing: %+v", rrBuck.Buckets)
	}
	b0, ok := rrBuck.Buckets.RMSSD[0].(float64)
	if !ok {
		t.Fatalf("bucket0 RMSSD = %T %v", rrBuck.Buckets.RMSSD[0], rrBuck.Buckets.RMSSD[0])
	}
	b1, ok := rrBuck.Buckets.RMSSD[1].(float64)
	if !ok {
		t.Fatalf("bucket1 RMSSD = %T %v", rrBuck.Buckets.RMSSD[1], rrBuck.Buckets.RMSSD[1])
	}
	approx(t, "bucket0 rmssd", b0, math.Sqrt((3600+1600)/2.0), 1e-6)
	approx(t, "bucket1 rmssd", b1, math.Sqrt((12100+900)/2.0), 1e-6)
	if rrBuck.Stats == nil || rrBuck.Stats.Count != 10 {
		t.Fatalf("bucketed RR stats = %+v", rrBuck.Stats)
	}

	// Telemetry summary uses the same raw streams.
	tel, err := eng.Telemetry(ctx)
	if err != nil || !tel.Available || tel.MeanRmssdMs == nil || tel.SdnnMs == nil || tel.Pnn50Pct == nil {
		t.Fatalf("Telemetry = %+v, %v", tel, err)
	}
	if tel.SpanHours != 120.0/3600.0 {
		t.Fatalf("Telemetry span hours = %v", tel.SpanHours)
	}
	if tel.GoodSignalPct == nil || tel.MissingHrPct == nil || tel.SkinTempAvgC == nil {
		t.Fatalf("Telemetry quality fields = %+v", tel)
	}

	// --- Empty engine behaviour ---
	emptyEng, _, _ := openTestEngine(t)
	emptyRanges, err := emptyEng.RawRanges(ctx, st)
	if err != nil || emptyRanges.HasRaw || emptyRanges.Devices == nil || emptyRanges.AvailableDays == nil {
		t.Fatalf("empty RawRanges = %+v, %v", emptyRanges, err)
	}
	if ok, err := emptyEng.HasOneHzOverlap(ctx, 0, 1); err != nil || ok {
		t.Fatalf("empty HasOneHzOverlap = %v, %v", ok, err)
	}
	emptySeries, err := emptyEng.RawSeries(ctx, 0, 10, nil, nil, 0)
	if err != nil || emptySeries.Mode != "raw" || emptySeries.Raw == nil || len(emptySeries.Stats) == 0 {
		t.Fatalf("empty RawSeries = %+v, %v", emptySeries, err)
	}
	emptyRR, err := emptyEng.RawRR(ctx, 0, 10, nil, 0)
	if err != nil || emptyRR.Mode != "beats" || emptyRR.RRMs == nil || emptyRR.Stats.Count != 0 {
		t.Fatalf("empty RawRR = %+v, %v", emptyRR, err)
	}
	if emptyEng.ParquetBytes() != 0 {
		t.Fatalf("empty ParquetBytes = %d", emptyEng.ParquetBytes())
	}
}

func strPtr(s string) *string { return &s }

func TestSQLWorkbenchQueriesSchemaPresetsExports(t *testing.T) {
	ctx := context.Background()
	eng, st, _ := openTestEngine(t)
	day := testBaseMs / 86400000
	key := PartitionKey{DeviceID: "dev1", UTCDay: day, Date: "2026-01-05"}

	// Populate meta tables.
	days := []struct {
		date     string
		imported bool
		source   string
	}{{"2026-01-05", false, "band"}, {"2026-01-06", false, "band"}, {"2026-01-07", true, "whoop_export"}}
	metrics := map[string][]float64{
		"readiness": {70, 72, 68}, "rmssd": {60, 62, 55}, "rhr": {54, 53, 56},
		"strain": {8, 9, 6}, "tst_min": {450, 460, 430}, "efficiency": {88, 90, 85},
		"resp_rate": {14.2, 14.1, 14.8}, "spo2": {96.5, 96.8, 96.1}, "calories_total": {2200, 2300, 2100},
		"rem_min": {90, 95, 80}, "deep_min": {80, 82, 70}, "light_min": {280, 283, 280},
	}
	for i, d := range days {
		if err := st.UpsertDayResult(ctx, d.date, 141, `{"date":"`+d.date+`"}`, `{}`, 100, true, false, false,
			d.imported, ptrF(metrics["rhr"][i]), ptrF(metrics["rmssd"][i]), ptrF(metrics["readiness"][i]),
			d.source, "gen5"); err != nil {
			t.Fatal(err)
		}
		for k, vals := range metrics {
			if err := st.UpsertMetric(ctx, d.date, k, ptrF(vals[i])); err != nil {
				t.Fatal(err)
			}
		}
		if err := st.UpsertMetricVersion(ctx, d.date, ptrI(141), d.source, "gen5", "dev1", "ph"); err != nil {
			t.Fatal(err)
		}
	}
	session1Start := testBaseMs/1000 + 12*3600
	if err := st.UpsertSession(ctx, sessionModel("s1", session1Start, session1Start+1800, "run", 42.5, 11.5, 181.5)); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertSession(ctx, sessionModel("s2", session1Start+86400, session1Start+86400+3600, "ride", 60.0, 9.0, 165.0)); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertBattery(ctx, "dev1", testBaseMs/1000+100, ptrF(85), ptrI(1), ptrI(1), nil, nil, "band"); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertBattery(ctx, "dev1", testBaseMs/1000+160, ptrF(80), ptrI(1), ptrI(1), nil, nil, "band"); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertBandEvent(ctx, "dev1", "aa", 1, "wake", testBaseMs/1000+20, `{"motion":1}`, 0); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertBandEvent(ctx, "dev1", "ab", 2, "sleep", testBaseMs/1000+80, ``, 0); err != nil {
		t.Fatal(err)
	}

	// Populate raw Parquet so onehz / rr / one_min views are real.
	if _, err := eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{key: oneHzRowsForTest(60)}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.WriteRRPartitions(ctx, map[PartitionKey][]RRRow{key: rrRowsForTest()}); err != nil {
		t.Fatal(err)
	}
	if err := eng.RefreshMeta(ctx, st); err != nil {
		t.Fatal(err)
	}

	// Valid SELECTs across every workbench table.
	queries := []struct {
		name    string
		sql     string
		row     int
		col     int
		wantCnt int64
	}{
		{"day_results", `SELECT day_id, algo_version, imported FROM day_results ORDER BY day_id`, 3, 3, 0},
		{"daily_metrics", `SELECT COUNT(*) AS n FROM daily_metrics`, 1, 1, 3},
		{"sessions", `SELECT id, type, duration_min FROM sessions ORDER BY start_ts_ms`, 2, 3, 0},
		{"metric_series", `SELECT COUNT(*) AS n FROM metric_series WHERE key='readiness'`, 1, 1, 3},
		{"onehz", `SELECT COUNT(*) AS n FROM onehz`, 1, 1, 60},
		{"one_min", `SELECT COUNT(*) AS n FROM one_min`, 1, 1, 1},
		{"rr", `SELECT COUNT(*) AS n FROM rr`, 1, 1, 10},
		{"band_battery", `SELECT COUNT(*) AS n FROM band_battery`, 1, 1, 2},
		{"band_events", `SELECT COUNT(*) AS n FROM band_events`, 1, 1, 2},
	}
	for _, tc := range queries {
		res, err := eng.Query(ctx, tc.sql, 100)
		if err != nil {
			t.Errorf("%s query failed: %v", tc.name, err)
			continue
		}
		if res.RowCount != tc.row || len(res.Columns) != tc.col {
			t.Errorf("%s result rows=%d cols=%d, want %d/%d", tc.name, res.RowCount, len(res.Columns), tc.row, tc.col)
		}
		if tc.wantCnt > 0 && toI64(t, res.Rows[0][0]) != tc.wantCnt {
			t.Errorf("%s count = %v, want %d", tc.name, res.Rows[0][0], tc.wantCnt)
		}
	}

	// Row cap and truncation flag.
	trunc, err := eng.Query(ctx, `SELECT ts_ms, hr FROM onehz ORDER BY ts_ms`, 5)
	if err != nil || len(trunc.Rows) != 5 || trunc.RowCount != 5 || !trunc.Truncated {
		t.Fatalf("truncated query = %+v, %v", trunc, err)
	}

	// SQL guard bypass attempts are rejected before DuckDB executes them.
	bypasses := []string{
		`SELECT * FROM read_text('/proc/self/environ')`,
		`SELECT * FROM read_csv('secrets.csv')`,
		`SELECT * FROM read_parquet('/tmp/x.parquet')`,
		`SELECT * FROM glob('/tmp/*')`,
		`SELECT * FROM read_text('http://evil.example/x')`,
		`SELECT * FROM duckdb_secrets()`,
		`SELECT * FROM onehz WHERE 1=1 AND '/proc/self/environ' = 'x'`,
		`DROP TABLE onehz`,
	}
	for _, q := range bypasses {
		if _, err := eng.Query(ctx, q, 10); err == nil {
			t.Errorf("Query(%q) was not rejected", q)
		} else if !errors.Is(err, sqlguard.ErrRejected) {
			t.Errorf("Query(%q) error = %v, want ErrRejected", q, err)
		}
		if err := eng.ExportCSV(ctx, q, &bytes.Buffer{}); err == nil {
			t.Errorf("ExportCSV(%q) was not rejected", q)
		}
		if _, err := eng.ExportParquet(ctx, q); err == nil {
			t.Errorf("ExportParquet(%q) was not rejected", q)
		}
	}

	// Schema() and SchemaResponse() include all workbench objects, and every
	// preset executes without SQL errors on the populated engine.
	schema, err := eng.Schema(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(schema) != 10 {
		t.Fatalf("Schema len = %d, want 10", len(schema))
	}
	byName := map[string]TableInfo{}
	for _, ti := range schema {
		byName[ti.Name] = ti
		if len(ti.Columns) == 0 {
			t.Errorf("table %s has no columns", ti.Name)
		}
	}
	wantCounts := map[string]int64{
		"onehz": 60, "rr": 10, "one_min": 1, "daily_metrics": 3, "day_results": 3,
		"sessions": 2, "band_battery": 2, "band_events": 2, "domain_rows": 0,
	}
	for name, want := range wantCounts {
		ti, ok := byName[name]
		if !ok {
			t.Errorf("Schema missing %s", name)
			continue
		}
		if ti.RowCount != want {
			t.Errorf("Schema %s rowCount = %d, want %d", name, ti.RowCount, want)
		}
	}
	if byName["onehz"].Kind != "view" || byName["daily_metrics"].Kind != "table" {
		t.Errorf("Schema kinds = onehz:%s daily:%s", byName["onehz"].Kind, byName["daily_metrics"].Kind)
	}
	resp, err := eng.SchemaResponse(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(resp.Tables) != 10 || len(resp.Presets) != 10 {
		t.Fatalf("SchemaResponse tables=%d presets=%d", len(resp.Tables), len(resp.Presets))
	}
	if len(Presets()) != 10 {
		t.Fatalf("Presets len = %d, want 10", len(Presets()))
	}
	for _, p := range resp.Presets {
		if p.ID == "" || p.Title == "" || p.Description == "" || p.SQL == "" {
			t.Errorf("incomplete preset %+v", p)
		}
		qres, err := eng.Query(ctx, p.SQL, 500)
		if err != nil {
			t.Errorf("preset %s (%s) failed: %v", p.ID, p.Title, err)
			continue
		}
		if len(qres.Columns) == 0 {
			t.Errorf("preset %s returned no columns", p.ID)
		}
	}

	// CSV export is valid CSV with header and rows.
	var csvBuf bytes.Buffer
	if err := eng.ExportCSV(ctx, `SELECT date, readiness FROM daily_metrics ORDER BY date`, &csvBuf); err != nil {
		t.Fatal(err)
	}
	records, err := csv.NewReader(&csvBuf).ReadAll()
	if err != nil {
		t.Fatalf("invalid CSV export: %v\n%s", err, csvBuf.String())
	}
	if len(records) != 4 || records[0][0] != "date" || records[0][1] != "readiness" {
		t.Fatalf("CSV records = %v", records)
	}
	if records[1][0] != "2026-01-05" {
		t.Fatalf("CSV first data row = %v", records[1])
	}
	v, err := strconv.ParseFloat(records[1][1], 64)
	if err != nil || v != 70 {
		t.Fatalf("CSV readiness = %q (%v)", records[1][1], err)
	}

	// Parquet export starts/ends with PAR1 and is readable by DuckDB.
	pqPath, err := eng.ExportParquet(ctx, `SELECT date, readiness FROM daily_metrics ORDER BY date`)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(pqPath)
	pqBytes, err := os.ReadFile(pqPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(pqBytes) < 8 || string(pqBytes[:4]) != "PAR1" || string(pqBytes[len(pqBytes)-4:]) != "PAR1" {
		t.Fatalf("parquet magic invalid: len=%d prefix=%q suffix=%q", len(pqBytes), pqBytes[:minInt(4, len(pqBytes))], pqBytes[maxInt(0, len(pqBytes)-4):])
	}
	var pqCount int
	if err := eng.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM read_parquet(`+sqlString(pqPath)+`)`).Scan(&pqCount); err != nil {
		t.Fatalf("reading exported parquet: %v", err)
	}
	if pqCount != 3 {
		t.Fatalf("exported parquet rows = %d, want 3", pqCount)
	}
	if err := eng.ExportCSV(ctx, `SHOW TABLES`, &bytes.Buffer{}); err == nil {
		t.Fatal("CSV export should reject non-SELECT statements")
	}
	if _, err := eng.ExportParquet(ctx, `DESCRIBE onehz`); err == nil {
		t.Fatal("Parquet export should reject non-SELECT statements")
	}
}

func TestRefreshMetaLargeBudgetAndParquetStageCleanup(t *testing.T) {
	ctx := context.Background()
	eng, st, _ := openTestEngine(t)

	const (
		numDays       = 210
		numSessions   = 250
		numBattery    = 2100
		numEvents     = 5100
		metricsPerDay = 4
	)
	baseSec := testBaseMs / 1000

	tx, err := st.DB().Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()

	// Day results: 210 rows, including all-NULL metrics and text on day zero.
	dayStmt, err := tx.Prepare(`INSERT INTO day_results
		(day_id,algo_version,payload_json,window_json,computed_at,finalized,skipped,partial,imported,
		 rhr,rmssd,readiness,source,device_family) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	metricStmt, err := tx.Prepare(`INSERT INTO metric_series (date,key,value) VALUES (?,?,?)`)
	if err != nil {
		dayStmt.Close()
		t.Fatal(err)
	}
	for i := 0; i < numDays; i++ {
		date := time.UnixMilli(testBaseMs + int64(i)*86400000).UTC().Format("2006-01-02")
		flag := func(mod int) int {
			if i%mod == 0 {
				return 1
			}
			return 0
		}
		var rhr, rmssd, readiness, source, deviceFamily any
		if i > 0 {
			rhr, rmssd, readiness = 50.0+float64(i%5), 40.0+float64(i%7), 70.0+float64(i%3)
			source, deviceFamily = "band", "gen5"
		}
		if _, err := dayStmt.Exec(date, 141, fmt.Sprintf(`{"date":%q}`, date), "{}", 1000+i,
			flag(2), flag(5), flag(7), flag(3),
			rhr, rmssd, readiness, source, deviceFamily); err != nil {
			t.Fatal(err)
		}
		for _, key := range []string{"readiness", "rmssd", "rhr", "stress"} {
			var val any
			switch key {
			case "readiness":
				val = 70.0 + float64(i%5)
			case "rmssd":
				if i > 0 {
					val = 50.0 + float64(i%7)
				}
			case "rhr":
				if i%2 == 0 {
					val = 55.0 + float64(i%3)
				}
			case "stress":
				if i%4 != 0 {
					val = 20.0 + float64(i%4)
				}
			}
			if _, err := metricStmt.Exec(date, key, val); err != nil {
				t.Fatal(err)
			}
		}
	}
	dayStmt.Close()
	metricStmt.Close()

	sessionStmt, err := tx.Prepare(`INSERT INTO sessions
		(id,start_ts,end_ts,type,status,duration_min,strain,calories,max_hr,avg_hr,source,device_family)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < numSessions; i++ {
		start := baseSec + int64(i)*3600
		var end, dur, strain, cal, maxHR, avgHR, devFamily any
		if i > 0 {
			end = start + 1800
			dur = 30.0 + float64(i%10)
			strain = 8.5 + float64(i%4)
			cal = 300.0 + float64(i%50)
			maxHR = 170.0 + float64(i%10)
			avgHR = 140.0 + float64(i%10)
			devFamily = "gen5"
		}
		if _, err := sessionStmt.Exec(fmt.Sprintf("sess-%d", i), start, end, "run", "recorded",
			dur, strain, cal, maxHR, avgHR, "band", devFamily); err != nil {
			t.Fatal(err)
		}
	}
	sessionStmt.Close()

	batteryStmt, err := tx.Prepare(`INSERT INTO band_battery
		(device_id,ts,battery_pct,charging,wrist_on,source) VALUES (?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < numBattery; i++ {
		ts := baseSec + int64(i)*60
		var pct, charging, wristOn any
		if i > 0 {
			pct = 80.0 + float64(i%20)*0.5
			charging = i % 6
			wristOn = i % 2
		}
		if _, err := batteryStmt.Exec("dev1", ts, pct, charging, wristOn, "band"); err != nil {
			t.Fatal(err)
		}
	}
	batteryStmt.Close()

	eventStmt, err := tx.Prepare(`INSERT INTO band_events
		(device_id,hex,event_id,name,ts,payload_json,captured_at) VALUES (?,?,?,?,?,?,?)`)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < numEvents; i++ {
		payload := ""
		if i > 0 {
			payload = fmt.Sprintf(`{"i":%d}`, i)
		}
		if _, err := eventStmt.Exec("dev1", fmt.Sprintf("h%x", i), i,
			fmt.Sprintf("evt-%d", i%10), baseSec+int64(i), payload, 0); err != nil {
			t.Fatal(err)
		}
	}
	eventStmt.Close()
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	if err := eng.RefreshMeta(ctx, st); err != nil {
		t.Fatal(err)
	}
	// A second refresh replaces the existing target tables cleanly.
	if err := eng.RefreshMeta(ctx, st); err != nil {
		t.Fatal(err)
	}

	mustCount := func(sql string, want int64) {
		t.Helper()
		res, err := eng.Query(ctx, sql, 10)
		if err != nil || res.RowCount != 1 || toI64(t, res.Rows[0][0]) != want {
			t.Fatalf("query %q = %+v, %v; want %d", sql, res, err, want)
		}
	}
	mustCount(`SELECT COUNT(*) FROM daily_metrics`, numDays)
	mustCount(`SELECT COUNT(*) FROM day_results`, numDays)
	mustCount(`SELECT COUNT(*) FROM sessions`, numSessions)
	mustCount(`SELECT COUNT(*) FROM band_battery`, numBattery)
	mustCount(`SELECT COUNT(*) FROM band_events`, numEvents)
	mustCount(`SELECT COUNT(*) FROM metric_series`, numDays*metricsPerDay)

	assertNoStageOrMerged := func() {
		t.Helper()
		rows, err := eng.db.QueryContext(ctx, `SELECT table_name FROM information_schema.tables
			WHERE table_schema='main' AND (table_name LIKE 'stage_%' OR table_name LIKE 'merged_%')`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var leftovers []string
		for rows.Next() {
			var name string
			if err := rows.Scan(&name); err != nil {
				t.Fatal(err)
			}
			leftovers = append(leftovers, name)
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		if len(leftovers) != 0 {
			t.Fatalf("temporary DuckDB tables left behind: %v", leftovers)
		}
	}
	assertNoStageOrMerged()

	// Daily metrics preserve NULL metrics and boolean flags.
	res, err := eng.Query(ctx, `SELECT readiness, rmssd, rhr, imported, finalized
		FROM daily_metrics WHERE date='2026-01-05'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	approx(t, "daily readiness", res.Rows[0][0].(float64), 70, 1e-9)
	if res.Rows[0][1] != nil {
		t.Fatalf("daily_metrics NULL rmssd not preserved: %#v", res.Rows[0])
	}
	if toI64(t, res.Rows[0][2]) != 55 {
		t.Fatalf("daily_metrics rhr = %#v, want 55", res.Rows[0][2])
	}
	if res.Rows[0][3] != true || res.Rows[0][4] != true {
		t.Fatalf("daily_metrics booleans = %#v", res.Rows[0][3:5])
	}
	res, err = eng.Query(ctx, `SELECT rmssd, rhr FROM daily_metrics WHERE date='2026-01-06'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows[0][0] == nil || res.Rows[0][1] != nil {
		t.Fatalf("daily_metrics day1 values = %#v, want rmssd set and rhr NULL", res.Rows[0])
	}

	// day_results preserves NULL metrics and NULL text columns.
	res, err = eng.Query(ctx, `SELECT algo_version, finalized, skipped, partial, imported,
		rhr, rmssd, readiness, source, device_family
		FROM day_results WHERE day_id='2026-01-05' AND algo_version=141`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if toI64(t, res.Rows[0][0]) != 141 {
		t.Fatalf("day_results algo_version = %v", res.Rows[0][0])
	}
	for i := 1; i <= 4; i++ {
		if res.Rows[0][i] != true {
			t.Fatalf("day_results flag %d = %#v, want true", i, res.Rows[0][i])
		}
	}
	for i := 5; i <= 9; i++ {
		if res.Rows[0][i] != nil {
			t.Fatalf("day_results NULL column %d = %#v", i, res.Rows[0][i])
		}
	}
	res, err = eng.Query(ctx, `SELECT finalized, imported, rhr, source, device_family
		FROM day_results WHERE day_id='2026-01-06' AND algo_version=141`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows[0][0] != false || res.Rows[0][1] != false ||
		res.Rows[0][2] == nil || res.Rows[0][3] != "band" || res.Rows[0][4] != "gen5" {
		t.Fatalf("day_results day1 = %#v", res.Rows[0])
	}

	// Sessions preserve timestamp conversion, date derivation and NULLs.
	res, err = eng.Query(ctx, `SELECT date, start_ts_ms, end_ts_ms, duration_min, strain, calories,
		max_hr, avg_hr, source, device_family FROM sessions WHERE id='sess-0'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows[0][0] != "2026-01-05" || toI64(t, res.Rows[0][1]) != testBaseMs {
		t.Fatalf("session date/start = %#v", res.Rows[0][:2])
	}
	for i := 2; i <= 7; i++ {
		if res.Rows[0][i] != nil {
			t.Fatalf("session NULL column %d = %#v", i, res.Rows[0][i])
		}
	}
	if res.Rows[0][8] != "band" || res.Rows[0][9] != nil {
		t.Fatalf("session source/device_family = %#v", res.Rows[0][8:10])
	}
	res, err = eng.Query(ctx, `SELECT end_ts_ms, duration_min, device_family FROM sessions WHERE id='sess-1'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if toI64(t, res.Rows[0][0]) != (baseSec+3600+1800)*1000 || res.Rows[0][1] == nil || res.Rows[0][2] != "gen5" {
		t.Fatalf("session sess-1 = %#v", res.Rows[0])
	}

	// Battery and band events preserve ts*1000 conversion and NULLs.
	res, err = eng.Query(ctx, `SELECT ts_ms, battery_pct, charging, wrist_on, source
		FROM band_battery ORDER BY ts_ms LIMIT 1`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if toI64(t, res.Rows[0][0]) != baseSec*1000 || res.Rows[0][1] != nil ||
		res.Rows[0][2] != nil || res.Rows[0][3] != nil || res.Rows[0][4] != "band" {
		t.Fatalf("battery first row = %#v", res.Rows[0])
	}
	res, err = eng.Query(ctx, fmt.Sprintf(`SELECT battery_pct, charging, wrist_on
		FROM band_battery WHERE ts_ms=%d`, (baseSec+60)*1000), 10)
	if err != nil {
		t.Fatal(err)
	}
	approx(t, "battery_pct", res.Rows[0][0].(float64), 80.5, 1e-9)
	if toI64(t, res.Rows[0][1]) != 1 || toI64(t, res.Rows[0][2]) != 1 {
		t.Fatalf("battery row 1 = %#v", res.Rows[0])
	}
	res, err = eng.Query(ctx, `SELECT ts_ms, name, payload_json, event_id
		FROM band_events ORDER BY event_id LIMIT 2`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if toI64(t, res.Rows[0][0]) != baseSec*1000 || res.Rows[0][1] != "evt-0" ||
		res.Rows[0][2] != "" || toI64(t, res.Rows[0][3]) != 0 {
		t.Fatalf("event row 0 = %#v", res.Rows[0])
	}
	if res.Rows[1][2] != `{"i":1}` {
		t.Fatalf("event row 1 payload = %#v", res.Rows[1][2])
	}

	// metric_series preserves NULL values.
	res, err = eng.Query(ctx, `SELECT value FROM metric_series
		WHERE date='2026-01-05' AND key='rmssd'`, 10)
	if err != nil || res.RowCount != 1 || res.Rows[0][0] != nil {
		t.Fatalf("metric_series NULL = %+v, %v", res, err)
	}
	res, err = eng.Query(ctx, `SELECT value FROM metric_series
		WHERE date='2026-01-05' AND key='readiness'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	approx(t, "metric_series readiness", res.Rows[0][0].(float64), 70, 1e-9)

	// --- Parquet partition writes release stage/merged tables per call ---
	mkOneHz := func(device string, startMs int64, n int) []OneHzRow {
		out := make([]OneHzRow, 0, n)
		for i := 0; i < n; i++ {
			ts := startMs + int64(i)*1000
			out = append(out, OneHzRow{
				DeviceID: device, TsMs: ts, RecTs: ts / 1000,
				Counter: ptrI(int64(i)), Hr: ptrI(int64(60 + i%20)),
				Ax: ptrF(0.1), Ay: ptrF(-0.2), Az: ptrF(0.98),
				SkinTempC: ptrF(33 + float64(i%5)*0.5), DynAccelG: ptrF(0.2),
				SignalQualityLogvar: ptrF(-3.5), BandSleepState: ptrI(1),
				StepCount: ptrI(int64(100 + i)), DeviceFamily: "gen5",
				Source: "band", UTCDay: ts / 86400000,
			})
		}
		return out
	}
	mkRR := func(device string, startMs int64, n int) []RRRow {
		out := make([]RRRow, 0, n)
		for i := 0; i < n; i++ {
			ts := startMs + int64(i)*1000
			out = append(out, RRRow{
				DeviceID: device, TsMs: ts, RecTs: ts / 1000,
				BeatIndex: int64(i), RRMs: ptrI(int64(800 + i%100)),
				RRTSMs: ptrI(ts + int64(800+i%100)), DeviceFamily: "gen5",
				Source: "band", BeatTSMs: ptrI(ts), UTCDay: ts / 86400000,
			})
		}
		return out
	}

	day := testBaseMs / 86400000
	key1 := PartitionKey{DeviceID: "dev1", UTCDay: day, Date: "2026-01-05"}
	key2 := PartitionKey{DeviceID: "dev1", UTCDay: day + 1, Date: "2026-01-06"}
	keyDev2 := PartitionKey{DeviceID: "dev2", UTCDay: day, Date: "2026-01-05"}

	if n, err := eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{
		key1: mkOneHz("dev1", testBaseMs, 60),
	}); err != nil || n != 60 {
		t.Fatalf("WriteOneHzPartitions call 1 = %d, %v", n, err)
	}
	assertNoStageOrMerged()
	if n, err := eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{
		key1: mkOneHz("dev1", testBaseMs+60000, 30),
	}); err != nil || n != 30 {
		t.Fatalf("WriteOneHzPartitions call 2 = %d, %v", n, err)
	}
	assertNoStageOrMerged()
	if n, err := eng.WriteOneHzPartitions(ctx, map[PartitionKey][]OneHzRow{
		key2:    mkOneHz("dev1", testBaseMs+86400000, 40),
		keyDev2: mkOneHz("dev2", testBaseMs, 20),
	}); err != nil || n != 60 {
		t.Fatalf("WriteOneHzPartitions call 3 = %d, %v", n, err)
	}
	assertNoStageOrMerged()

	rrKey1 := mkRR("dev1", testBaseMs, 10)
	if n, err := eng.WriteRRPartitions(ctx, map[PartitionKey][]RRRow{key1: rrKey1}); err != nil || n != 10 {
		t.Fatalf("WriteRRPartitions call 1 = %d, %v", n, err)
	}
	assertNoStageOrMerged()
	if n, err := eng.WriteRRPartitions(ctx, map[PartitionKey][]RRRow{key1: rrKey1}); err != nil || n != 10 {
		t.Fatalf("WriteRRPartitions call 2 = %d, %v", n, err)
	}
	assertNoStageOrMerged()
	if n, err := eng.WriteRRPartitions(ctx, map[PartitionKey][]RRRow{
		key2:    mkRR("dev1", testBaseMs+86400000, 5),
		keyDev2: mkRR("dev2", testBaseMs, 6),
	}); err != nil || n != 11 {
		t.Fatalf("WriteRRPartitions call 3 = %d, %v", n, err)
	}
	assertNoStageOrMerged()

	mustCount(`SELECT COUNT(*) FROM onehz`, 150)
	mustCount(`SELECT COUNT(*) FROM rr`, 21)
	mustCount(`SELECT COUNT(*) FROM one_min`, 4)

	schema, err := eng.Schema(ctx)
	if err != nil {
		t.Fatal(err)
	}
	wantCounts := map[string]int64{
		"onehz": 150, "rr": 21, "one_min": 4,
		"daily_metrics": numDays, "day_results": numDays, "sessions": numSessions,
		"band_battery": numBattery, "band_events": numEvents,
		"metric_series": numDays * metricsPerDay, "domain_rows": 0,
	}
	if len(schema) != len(wantCounts) {
		t.Fatalf("Schema len = %d, want %d", len(schema), len(wantCounts))
	}
	for _, ti := range schema {
		if want, ok := wantCounts[ti.Name]; !ok || ti.RowCount != want {
			t.Errorf("Schema %s rowCount = %d, want %d", ti.Name, ti.RowCount, want)
		}
		if len(ti.Columns) == 0 {
			t.Errorf("Schema %s has no columns", ti.Name)
		}
	}
	assertNoStageOrMerged()
}

func TestRefreshMetaLongitudinalColumnsDomainRowsAndPresets(t *testing.T) {
	ctx := context.Background()
	eng, st, _ := openTestEngine(t)

	if err := st.UpsertBaseline(ctx, "tz_travel_guard", `{"offset_min":-300}`, 1); err != nil {
		t.Fatal(err)
	}
	payload := `{"sleep":{"window":{"value":{"onset_ms":21600000,"offset_ms":50400000}}}}`
	if err := st.UpsertDayResult(ctx, "2026-01-05", 141, payload, `{}`, 100, true, false, false, false,
		ptrF(52), ptrF(60), ptrF(78), "band", "gen5"); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertDayResult(ctx, "2026-01-06", 141, `{}`, `{}`, 200, true, false, false, true,
		nil, nil, nil, "whoop_export", "gen4"); err != nil {
		t.Fatal(err)
	}
	metrics := map[string]float64{
		"rmssd": 60, "ln_rmssd": 4.1,
		"hrv_cv": 5.5, "prsa_dc": 12.5, "dip_pct": 10.2, "brv_cv": 2.2, "skin_temp_z": 0.5,
		"trimp": 45.5, "steps": 9000, "active_min": 65, "awakenings": 2, "worn_min": 1420,
	}
	for k, v := range metrics {
		if err := st.UpsertMetric(ctx, "2026-01-05", k, ptrF(v)); err != nil {
			t.Fatal(err)
		}
	}
	sessStart := testBaseMs/1000 + 12*3600
	if err := st.UpsertSession(ctx, model.Session{
		ID: "sess-full", StartTs: sessStart, EndTs: ptrI(sessStart + 1800), Type: "run", Status: "recorded",
		DurationMin: ptrF(30), Strain: ptrF(10), Calories: ptrF(400), MaxHr: ptrF(180), AvgHr: ptrF(140),
		Source: "band", DeviceFamily: "gen5", ZoneMinJSON: `{"z1":10.5,"z2":4.5}`,
		Steps: ptrI(6000), CadenceSpm: ptrI(172), HRR: ptrF(24.5), VO2MaxEstimate: ptrF(52), RPE: ptrF(8),
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertSession(ctx, model.Session{
		ID: "sess-null", StartTs: sessStart + 3600, Type: "walk", Status: "recorded", Source: "band",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertDomainRow(ctx, "journal", "j1", "snap-1", `{"text":"hi"}`); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertDomainRow(ctx, "food_entry", "f1", "snap-1", `{"kcal":100}`); err != nil {
		t.Fatal(err)
	}

	if err := eng.RefreshMeta(ctx, st); err != nil {
		t.Fatal(err)
	}
	// A second refresh replaces the existing target tables cleanly.
	if err := eng.RefreshMeta(ctx, st); err != nil {
		t.Fatal(err)
	}

	res, err := eng.Query(ctx, `SELECT ln_rmssd, hrv_cv, prsa_dc, dip_pct, brv_cv, skin_temp_z,
		trimp, steps, active_min, awakenings, worn_min,
		sleep_onset_sec, sleep_offset_sec, midsleep_sec
		FROM daily_metrics WHERE date='2026-01-05'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if res.RowCount != 1 {
		t.Fatalf("daily_metrics rowCount = %d", res.RowCount)
	}
	wantFloats := []float64{4.1, 5.5, 12.5, 10.2, 2.2, 0.5, 45.5, 9000, 65, 2, 1420, 3600, 32400, 18000}
	for i, want := range wantFloats {
		v, ok := res.Rows[0][i].(float64)
		if !ok {
			t.Fatalf("daily_metrics col %d = %#v, want float64 %v", i, res.Rows[0][i], want)
		}
		approx(t, fmt.Sprintf("daily_metrics col %d", i), v, want, 1e-6)
	}
	res, err = eng.Query(ctx, `SELECT ln_rmssd, hrv_cv, trimp, steps, midsleep_sec
		FROM daily_metrics WHERE date='2026-01-06'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	for i, v := range res.Rows[0] {
		if v != nil {
			t.Fatalf("daily_metrics day2 NULL col %d = %#v", i, v)
		}
	}

	res, err = eng.Query(ctx, `SELECT zone_min_json, steps, cadence_spm, hrr_bpm, vo2max_estimate, rpe, device_family
		FROM sessions WHERE id='sess-full'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows[0][0] != `{"z1":10.5,"z2":4.5}` || toI64(t, res.Rows[0][1]) != 6000 ||
		toI64(t, res.Rows[0][2]) != 172 || res.Rows[0][6] != "gen5" {
		t.Fatalf("sessions extended row = %#v", res.Rows[0])
	}
	approx(t, "session hrr", res.Rows[0][3].(float64), 24.5, 1e-6)
	approx(t, "session vo2max", res.Rows[0][4].(float64), 52, 1e-6)
	approx(t, "session rpe", res.Rows[0][5].(float64), 8, 1e-6)
	res, err = eng.Query(ctx, `SELECT steps, cadence_spm, hrr_bpm, vo2max_estimate, rpe, device_family
		FROM sessions WHERE id='sess-null'`, 10)
	if err != nil {
		t.Fatal(err)
	}
	for i, v := range res.Rows[0] {
		if v != nil {
			t.Fatalf("sessions NULL col %d = %#v", i, v)
		}
	}

	res, err = eng.Query(ctx, `SELECT table_name, row_key, snapshot_id, payload_json
		FROM domain_rows ORDER BY table_name`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if res.RowCount != 2 || res.Rows[0][0] != "food_entry" || res.Rows[0][1] != "f1" ||
		res.Rows[0][2] != "snap-1" || res.Rows[0][3] != `{"kcal":100}` ||
		res.Rows[1][0] != "journal" || res.Rows[1][1] != "j1" || res.Rows[1][3] != `{"text":"hi"}` {
		t.Fatalf("domain_rows mirror = %#v", res.Rows)
	}

	schema, err := eng.Schema(ctx)
	if err != nil {
		t.Fatal(err)
	}
	foundDomain := false
	for _, ti := range schema {
		if ti.Name == "domain_rows" {
			foundDomain = true
			if ti.Kind != "table" || ti.RowCount != 2 || len(ti.Columns) != 4 {
				t.Fatalf("domain_rows schema = %+v", ti)
			}
		}
	}
	if !foundDomain {
		t.Fatal("Schema missing domain_rows")
	}

	ids := map[string]string{}
	for _, p := range Presets() {
		ids[p.ID] = p.Title
	}
	wantTitles := map[string]string{
		"monthly_cohorts":      "Monthly cohorts (HRV, RHR, sleep, strain)",
		"sleep_regularity":     "Bedtime, midsleep & weekend shift",
		"provenance_regimes":   "Compare provenance regimes (WHOOP vs native)",
		"weekly_training_load": "Weekly training volume & strain progression",
	}
	for id, title := range wantTitles {
		if got, ok := ids[id]; !ok || got != title {
			t.Fatalf("preset %s = %q (present=%v), want %q", id, got, ok, title)
		}
	}
	for _, p := range Presets() {
		qres, err := eng.Query(ctx, p.SQL, 500)
		if err != nil {
			t.Errorf("preset %s (%s) failed: %v", p.ID, p.Title, err)
			continue
		}
		if len(qres.Columns) == 0 {
			t.Errorf("preset %s returned no columns", p.ID)
		}
	}
}

func sessionModel(id string, start, end int64, typ string, dur, strain, maxHR float64) model.Session {
	return model.Session{ID: id, StartTs: start, EndTs: &end, Type: typ, Status: "recorded",
		DurationMin: &dur, Strain: &strain, MaxHr: &maxHR, AvgHr: ptrF(140), Calories: ptrF(400),
		Source: "band"}
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
