package insights

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"

	"openstrap-local/internal/model"
)

func pf(v float64) *float64 { return &v }
func pi(v int64) *int64     { return &v }

func assertJSONEmptyArray(t *testing.T, m map[string]json.RawMessage, key string) {
	t.Helper()
	raw, ok := m[key]
	if !ok {
		t.Errorf("missing key %q", key)
		return
	}
	if strings.TrimSpace(string(raw)) != "[]" {
		t.Errorf("%s = %s, want []", key, strings.TrimSpace(string(raw)))
	}
}

func TestDeterministicEmptyDatasetMarshalsEmptyArrays(t *testing.T) {
	res := Compute(Input{})
	if res == nil {
		t.Fatal("Compute returned nil")
	}
	data, err := json.Marshal(res)
	if err != nil {
		t.Fatal(err)
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(data, &top); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"cards", "anomalies", "correlations", "weekdayPatterns", "workoutImpacts"} {
		assertJSONEmptyArray(t, top, key)
	}
	var acwr map[string]json.RawMessage
	if err := json.Unmarshal(top["acwr"], &acwr); err != nil {
		t.Fatal(err)
	}
	assertJSONEmptyArray(t, acwr, "series")
	var sleep map[string]json.RawMessage
	if err := json.Unmarshal(top["sleepArchitecture"], &sleep); err != nil {
		t.Fatal(err)
	}
	assertJSONEmptyArray(t, sleep, "trend")

	for _, needle := range []string{
		`"cards":[]`, `"anomalies":[]`, `"correlations":[]`,
		`"weekdayPatterns":[]`, `"workoutImpacts":[]`, `"series":[]`, `"trend":[]`,
	} {
		if !strings.Contains(string(data), needle) {
			t.Errorf("empty payload missing %s:\n%s", needle, string(data))
		}
	}
	if strings.Contains(string(data), ":null") && strings.Contains(string(data), `"cards":null`) {
		t.Fatal("cards marshaled as null")
	}
}

func syntheticInsightInput() (Input, []string, int) {
	const n = 45
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	dates := make([]string, n)
	strain := make([]float64, n)
	for i := 0; i < n; i++ {
		dates[i] = base.AddDate(0, 0, i).Format("2006-01-02")
		if i < 38 {
			strain[i] = 8 + 4*math.Sin(float64(i)*0.75)
		} else {
			strain[i] = 20
		}
	}
	days := make([]model.DayPoint, n)
	last7TST := []float64{430, 450, 420, 460, 440, 430, 410}
	anomalyIdx := 36
	for i := 0; i < n; i++ {
		prev := 8.0
		if i > 0 {
			prev = strain[i-1]
		}
		norm := (prev - 8) / 4
		readiness := 70 - 5*norm + 2*math.Sin(float64(i)*1.7)
		rmssd := 60 - 8*norm + 4*math.Cos(float64(i)*1.3)
		rhr := 55 - 3*norm + 1.5*math.Cos(float64(i)*1.1)
		resp := 14.2 + 0.4*math.Sin(float64(i)*0.9)
		skin := 0.1 * math.Sin(float64(i)*1.2)
		tst := 445 + 15*math.Sin(float64(i)*0.6)
		if i >= 38 {
			tst = last7TST[i-38]
		}
		rem := tst * (0.22 + 0.02*math.Sin(float64(i)*0.5))
		deep := tst * (0.18 + 0.015*math.Cos(float64(i)*0.4))
		light := tst - rem - deep
		eff := 88 + 4*math.Sin(float64(i)*0.55)
		// Workout recovery effect: days after sessions at indices 9/19/29.
		if i == 10 || i == 20 || i == 30 {
			readiness -= 5
			rmssd *= 0.9
			rhr += 8
		}
		if i == anomalyIdx {
			readiness = 45
			rmssd = 35
			rhr = 67
			resp = 18
			skin = 2.5
		}
		s := strain[i]
		m := map[string]*float64{
			"strain": &s, "readiness": pf(readiness), "rmssd": pf(rmssd), "rhr": pf(rhr),
			"resp_rate": pf(resp), "skin_temp_z": pf(skin),
			"tst_min": pf(tst), "rem_min": pf(rem), "deep_min": pf(deep), "light_min": pf(light),
			"efficiency": pf(eff), "spo2": pf(96.5), "calories_total": pf(2200),
		}
		dp := model.DayPoint{Date: dates[i], Metrics: m, DeviceFamily: "gen5"}
		if i < 10 {
			dp.Source = "whoop_export"
			dp.Imported = true
			dp.AlgoVersion = 140
		} else {
			dp.Source = "band"
			dp.Imported = false
			dp.AlgoVersion = 141
		}
		days[i] = dp
	}
	sessionStart := func(idx int) int64 {
		d, _ := time.Parse("2006-01-02", dates[idx])
		return d.Add(10 * time.Hour).Unix()
	}
	var sessions []model.Session
	for _, idx := range []int{9, 19, 29} {
		start := sessionStart(idx)
		sessions = append(sessions, model.Session{
			ID: dates[idx] + "-run", StartTs: start, EndTs: pi(start + 1800), Type: "run",
			Status: "recorded", DurationMin: pf(42.5), Strain: pf(12.0), MaxHr: pf(181),
			AvgHr: pf(145), Source: "band",
		})
	}
	for _, idx := range []int{5, 15} {
		start := sessionStart(idx)
		sessions = append(sessions, model.Session{
			ID: dates[idx] + "-walk", StartTs: start, EndTs: pi(start + 900), Type: "walk",
			Status: "recorded", DurationMin: pf(15.0), Strain: pf(3.0), Source: "band",
		})
	}
	return Input{
		Days: days, Sessions: sessions, WindowDays: 45,
		Now: time.Date(2026, 2, 15, 12, 0, 0, 0, time.UTC),
	}, dates, anomalyIdx
}

func TestDeterministicMultiWeekDataset(t *testing.T) {
	in, dates, anomalyIdx := syntheticInsightInput()
	res := Compute(in)

	if res.WindowDays != 45 {
		t.Fatalf("WindowDays = %d", res.WindowDays)
	}
	if res.GeneratedAt != "2026-02-15T12:00:00Z" {
		t.Fatalf("GeneratedAt = %q", res.GeneratedAt)
	}
	if !strings.Contains(res.DataQualityNote, "Analysed 45 days (35 native band, 10 imported)") {
		t.Fatalf("DataQualityNote = %q", res.DataQualityNote)
	}

	// --- ACWR: last 7 days strain 20 vs 28-day chronic baseline ---
	if res.ACWR.Current == nil {
		t.Fatal("ACWR.Current is nil")
	}
	cur := res.ACWR.Current
	if cur.Date != dates[44] {
		t.Fatalf("ACWR.Current.Date = %q, want %q", cur.Date, dates[44])
	}
	if len(res.ACWR.Series) != 45 {
		t.Fatalf("ACWR series len = %d, want 45", len(res.ACWR.Series))
	}
	var chronicSum float64
	// Chronic 28-day window on the final day covers indices 17..44.
	for i := 17; i < 38; i++ {
		chronicSum += 8 + 4*math.Sin(float64(i)*0.75)
	}
	chronicSum += 7 * 20
	wantChronic := chronicSum / 28
	wantAcute := 20.0
	wantRatio := wantAcute / wantChronic
	if cur.Acute7d == nil || cur.Chronic28d == nil || cur.Ratio == nil {
		t.Fatalf("ACWR values missing: %+v", cur)
	}
	if math.Abs(*cur.Acute7d-wantAcute) > 1e-9 {
		t.Fatalf("Acute7d = %v, want %v", *cur.Acute7d, wantAcute)
	}
	if math.Abs(*cur.Chronic28d-wantChronic) > 1e-9 {
		t.Fatalf("Chronic28d = %v, want %v", *cur.Chronic28d, wantChronic)
	}
	if math.Abs(*cur.Ratio-wantRatio) > 1e-9 {
		t.Fatalf("Ratio = %v, want %v", *cur.Ratio, wantRatio)
	}
	if wantRatio <= 1.5 || cur.Zone != "overreaching" {
		t.Fatalf("zone = %q for ratio %.3f, want overreaching", cur.Zone, wantRatio)
	}
	lastPoint := res.ACWR.Series[len(res.ACWR.Series)-1]
	if lastPoint.Date != dates[44] || lastPoint.Ratio == nil || lastPoint.Strain == nil || *lastPoint.Strain != 20 {
		t.Fatalf("last ACWR point = %+v", lastPoint)
	}

	// --- Multi-signal anomaly detection ---
	if len(res.Anomalies) == 0 {
		t.Fatal("expected at least one anomaly")
	}
	var found *Anomaly
	for i := range res.Anomalies {
		if res.Anomalies[i].Date == dates[anomalyIdx] {
			found = &res.Anomalies[i]
			break
		}
	}
	if found == nil {
		t.Fatalf("anomaly %s not found in %+v", dates[anomalyIdx], res.Anomalies)
	}
	if len(found.Signals) < 2 {
		t.Fatalf("anomaly signals = %+v, want >=2 signals", found.Signals)
	}
	if found.Severity != "info" {
		t.Fatalf("stale anomaly severity = %q, want info", found.Severity)
	}
	if found.Recent || found.DaysAgo != 8 {
		t.Fatalf("stale anomaly recent=%v daysAgo=%d, want recent=false daysAgo=8", found.Recent, found.DaysAgo)
	}
	if found.Score == nil || *found.Score < 3.5 {
		t.Fatalf("anomaly score = %v, want >= 3.5", found.Score)
	}
	if found.Source != "band" {
		t.Fatalf("anomaly source = %q", found.Source)
	}
	metricSeen := map[string]bool{}
	for _, sig := range found.Signals {
		metricSeen[sig.Metric] = true
		if sig.Value == nil || sig.Baseline == nil || sig.ZScore == nil {
			t.Errorf("incomplete anomaly signal %+v", sig)
		}
	}
	if !metricSeen["readiness"] || !metricSeen["rmssd"] || !metricSeen["rhr"] {
		t.Fatalf("anomaly signals missing expected metrics: %v", metricSeen)
	}
	if !strings.Contains(found.Summary, "RHR") || !strings.Contains(found.Summary, "RMSSD") {
		t.Fatalf("anomaly summary = %q", found.Summary)
	}

	// --- Lagged correlations ---
	if len(res.Correlations) < 2 {
		t.Fatalf("correlations len = %d, want >= 2", len(res.Correlations))
	}
	var lagged *Correlation
	for i := range res.Correlations {
		c := &res.Correlations[i]
		if c.R == nil || c.N < 8 || c.Strength == "" || c.Direction == "" || c.Interpretation == "" {
			t.Errorf("incomplete correlation %+v", c)
		}
		if c.XMetric == "strain" && c.YMetric == "rmssd" && c.LagDays == 1 {
			lagged = c
		}
	}
	if lagged == nil {
		t.Fatalf("missing lagged strain->rmssd correlation: %+v", res.Correlations)
	}
	if *lagged.R >= 0 || lagged.Direction != "negative" {
		t.Fatalf("strain->next-day RMSSD correlation = %v (%s), want negative", *lagged.R, lagged.Direction)
	}
	if !strings.Contains(lagged.Interpretation, "next day") || !strings.Contains(lagged.Interpretation, "n=") {
		t.Fatalf("correlation interpretation = %q", lagged.Interpretation)
	}

	// --- Weekday patterns ---
	if len(res.WeekdayPatterns) != 7 {
		t.Fatalf("weekday patterns len = %d, want 7", len(res.WeekdayPatterns))
	}
	wantLabels := []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
	totalWeekdayDays := 0
	for i, wp := range res.WeekdayPatterns {
		if wp.Weekday != i || wp.Label != wantLabels[i] {
			t.Errorf("weekday %d = %+v", i, wp)
		}
		totalWeekdayDays += wp.Count
		if wp.Count == 0 {
			t.Errorf("weekday %s has zero count", wp.Label)
		}
		if wp.AvgReadiness == nil || wp.AvgHrv == nil || wp.AvgRhr == nil || wp.AvgStrain == nil || wp.AvgSleepMin == nil {
			t.Errorf("weekday %s missing averages: %+v", wp.Label, wp)
		}
	}
	if totalWeekdayDays != 45 {
		t.Fatalf("weekday counts sum = %d, want 45", totalWeekdayDays)
	}

	// --- Workout impacts (only run has >=3 sessions) ---
	if len(res.WorkoutImpacts) != 1 {
		t.Fatalf("workout impacts = %+v, want exactly run", res.WorkoutImpacts)
	}
	wi := res.WorkoutImpacts[0]
	if wi.Type != "run" || wi.Count != 3 {
		t.Fatalf("workout impact = %+v", wi)
	}
	if wi.AvgStrain == nil || *wi.AvgStrain != 12 {
		t.Fatalf("workout avg strain = %v", wi.AvgStrain)
	}
	if wi.NextDayReadinessDelta == nil || *wi.NextDayReadinessDelta >= -2 {
		t.Fatalf("next-day readiness delta = %v, want negative (< -2)", wi.NextDayReadinessDelta)
	}
	if wi.NextDayHrvPctDelta == nil || *wi.NextDayHrvPctDelta >= 0 {
		t.Fatalf("next-day HRV pct delta = %v, want negative", wi.NextDayHrvPctDelta)
	}
	if wi.NextDayRhrDelta == nil || *wi.NextDayRhrDelta <= 0 {
		t.Fatalf("next-day RHR delta = %v, want positive", wi.NextDayRhrDelta)
	}

	// --- Sleep architecture, debt and consistency ---
	sa := res.SleepArchitecture
	if sa.AvgTstMin == nil || sa.AvgRemPct == nil || sa.AvgDeepPct == nil || sa.AvgEfficiency == nil {
		t.Fatalf("sleep averages missing: %+v", sa)
	}
	if *sa.AvgRemPct < 15 || *sa.AvgRemPct > 30 || *sa.AvgDeepPct < 12 || *sa.AvgDeepPct > 25 {
		t.Fatalf("sleep stage percentages = rem %v deep %v", *sa.AvgRemPct, *sa.AvgDeepPct)
	}
	// Sleep need falls back to the personal 28-day median TST when there are no
	// realistic sleep_need_min nights; the synthetic sleeper averages 441.59 min.
	sleepNeed := 441.59267438242466
	if sa.SleepNeedMin == nil || math.Abs(*sa.SleepNeedMin-sleepNeed) > 1e-6 || sa.SleepNeedSource != "personal_28d_median" {
		t.Fatalf("SleepNeedMin = %v source=%q, want %.6f personal_28d_median", sa.SleepNeedMin, sa.SleepNeedSource, sleepNeed)
	}
	wantDebt7d := 0.0
	for _, v := range []float64{430, 450, 420, 460, 440, 430, 410} {
		if v < sleepNeed {
			wantDebt7d += sleepNeed - v
		}
	}
	if sa.SleepDebt7dMin == nil || math.Abs(*sa.SleepDebt7dMin-wantDebt7d) > 1e-6 {
		t.Fatalf("SleepDebt7dMin = %v, want %.6f", sa.SleepDebt7dMin, wantDebt7d)
	}
	if sa.ConsistencyScore == nil || *sa.ConsistencyScore < 0 || *sa.ConsistencyScore > 100 {
		t.Fatalf("ConsistencyScore = %v", sa.ConsistencyScore)
	}
	if len(sa.Trend) != 45 {
		t.Fatalf("sleep trend len = %d, want 45 (full window, no 30-day cap)", len(sa.Trend))
	}
	lastTrend := sa.Trend[len(sa.Trend)-1]
	if lastTrend.Date != dates[44] || lastTrend.TstMin == nil || lastTrend.RemMin == nil ||
		lastTrend.DeepMin == nil || lastTrend.LightMin == nil || lastTrend.Efficiency == nil {
		t.Fatalf("last sleep trend point = %+v", lastTrend)
	}

	// --- Cards ---
	if len(res.Cards) == 0 {
		t.Fatal("expected insight cards")
	}
	cardIDs := map[string]bool{}
	for _, c := range res.Cards {
		cardIDs[c.ID] = true
		if c.Title == "" || c.Detail == "" || c.Evidence == "" || c.Severity == "" {
			t.Errorf("incomplete card %+v", c)
		}
	}
	for _, want := range []string{
		"acwr-current", "anomaly-latest", "correlation-top", "sleep-debt",
		"sleep-consistency", "workout-impact", "rhr-latest", "hrv-latest",
	} {
		if !cardIDs[want] {
			t.Errorf("missing insight card %q; have %v", want, cardIDs)
		}
	}
	// Severity ordering: alert cards come before warnings/info/positive.
	rank := map[string]int{"alert": 0, "warning": 1, "positive": 2, "info": 3}
	for i := 1; i < len(res.Cards); i++ {
		if rank[res.Cards[i-1].Severity] > rank[res.Cards[i].Severity] {
			t.Errorf("cards not ordered by severity: %s then %s", res.Cards[i-1].Severity, res.Cards[i].Severity)
			break
		}
	}
}
