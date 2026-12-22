package insights

import (
	"context"
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"

	"openstrap-local/internal/model"
)

func dayPoint(date, source, device string, algo int64, m map[string]*float64) model.DayPoint {
	return model.DayPoint{
		Date: date, Source: source, DeviceFamily: device, AlgoVersion: algo,
		Imported: source == "whoop_export", Metrics: m,
	}
}

func waveDates(start string, n int) []string {
	t, _ := time.Parse("2006-01-02", start)
	out := make([]string, n)
	for i := 0; i < n; i++ {
		out[i] = t.AddDate(0, 0, i).Format("2006-01-02")
	}
	return out
}

func TestWaveBCalendarAlignedCorrelationsAndBH(t *testing.T) {
	dates := waveDates("2026-01-01", 70)
	// Drop a few dates so array-index lags differ from calendar lags.
	drop := map[int]bool{15: true, 16: true, 30: true, 47: true}
	var days []model.DayPoint
	strainByDate := map[string]float64{}
	rmssdByDate := map[string]float64{}
	for i, date := range dates {
		if drop[i] {
			continue
		}
		strain := 8 + 3*math.Sin(float64(i)*0.6)
		rmssd := 60 + 2*math.Cos(float64(i)*0.4)
		if prev, ok := strainByDate[dateAdd(date, -1)]; ok {
			rmssd = 85 - 4*prev
		}
		strainByDate[date] = strain
		rmssdByDate[date] = rmssd
		m := map[string]*float64{
			"strain": pf(strain), "rmssd": pf(rmssd), "readiness": pf(70 + 2*math.Sin(float64(i))),
			"tst_min": pf(450 + 10*math.Sin(float64(i)*0.3)), "deep_min": pf(80),
			"efficiency": pf(90), "rhr": pf(55),
		}
		days = append(days, dayPoint(date, "band", "gen5", 141, m))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	var lagged *Correlation
	for i := range res.Correlations {
		c := &res.Correlations[i]
		if c.XMetric == "strain" && c.YMetric == "rmssd" && c.LagDays == 1 {
			lagged = c
		}
	}
	if lagged == nil {
		t.Fatalf("missing lagged correlation: %+v", res.Correlations)
	}
	if lagged.R == nil || *lagged.R > -0.8 {
		t.Fatalf("calendar lagged r = %v, want strong negative", lagged.R)
	}
	// The calendar join must only count pairs whose next calendar day exists.
	wantN := 0
	present := map[string]bool{}
	for _, d := range days {
		present[d.Date] = true
	}
	for _, d := range days {
		if _, ok := strainByDate[d.Date]; ok {
			if _, ok2 := rmssdByDate[dateAdd(d.Date, 1)]; ok2 {
				wantN++
			}
		}
	}
	if lagged.N != wantN {
		t.Fatalf("lagged n = %d, want %d calendar pairs", lagged.N, wantN)
	}
	if lagged.SpearmanR == nil || lagged.NEff == nil || lagged.PValue == nil || lagged.QValue == nil {
		t.Fatalf("missing stats fields: %+v", lagged)
	}
	if !lagged.Significant || *lagged.QValue > 0.10 {
		t.Fatalf("expected significant BH-FDR result: %+v", lagged)
	}
	if lagged.PlainMeaning == "" || lagged.Interpretation == "" {
		t.Fatalf("missing plain meaning/interpretation: %+v", lagged)
	}
}

func TestWaveBProvenanceSegmentedAutonomic(t *testing.T) {
	dates := waveDates("2026-01-01", 80)
	days := make([]model.DayPoint, 0, len(dates))
	for i, date := range dates {
		rmssd := 90.0
		rhr := 50.0
		source, device, algo := "whoop_export", "whoop4", int64(140)
		if i >= 35 {
			rmssd = 45.0
			rhr = 60.0
			source, device, algo = "band", "gen5", 141
		}
		m := map[string]*float64{
			"rmssd": pf(rmssd), "rhr": pf(rhr), "readiness": pf(70),
			"tst_min": pf(450), "strain": pf(8),
		}
		days = append(days, dayPoint(date, source, device, algo, m))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	a := res.Autonomic
	if a.Calibrating || a.Pattern != "adapted" {
		t.Fatalf("autonomic pattern = %q calibrating=%v, want adapted", a.Pattern, a.Calibrating)
	}
	if a.Baseline60d == nil || a.LnRMSSD7d == nil || a.SWC == nil {
		t.Fatalf("missing autonomic values: %+v", a)
	}
	wantBase := math.Log(45)
	if math.Abs(*a.Baseline60d-wantBase) > 0.05 {
		t.Fatalf("baseline60d = %.4f, want same-regime ln(45)=%.4f (not blended with whoop ln(90))", *a.Baseline60d, wantBase)
	}
	if *a.Baseline60d > math.Log(55) {
		t.Fatalf("baseline was blended across regimes: %.4f", *a.Baseline60d)
	}
	if a.N60 < 30 || a.N90 < a.N60 {
		t.Fatalf("baseline sample sizes n60=%d n90=%d", a.N60, a.N90)
	}
	if a.CV7 == nil || a.BaselineCV == nil || a.RHR7 == nil || a.RHRBaseline60d == nil {
		t.Fatalf("missing CV/RHR fields: %+v", a)
	}
	if a.Headline == "" || a.WhatItMeans == "" || a.WhatToTry == "" {
		t.Fatalf("missing plain-English autonomic fields")
	}

	// A new short regime must calibrate rather than borrow the old regime's baseline.
	short := days[:70]
	for i := 60; i < 70; i++ {
		short[i].Source = "band"
		short[i].DeviceFamily = "gen6"
		short[i].AlgoVersion = 150
	}
	resShort := Compute(Input{Days: short, WindowDays: 0})
	if !resShort.Autonomic.Calibrating || resShort.Autonomic.Pattern != "calibrating" {
		t.Fatalf("new short regime should calibrate: %+v", resShort.Autonomic)
	}
}

func TestWaveBAutonomicPatternStates(t *testing.T) {
	makeDays := func(lastRMSSD, lastRHR float64, n int) []model.DayPoint {
		dates := waveDates("2026-01-01", n)
		days := make([]model.DayPoint, 0, n)
		for i, date := range dates {
			rmssd := 60 + 2*math.Sin(float64(i)*0.5)
			rhr := 55 + 0.5*math.Cos(float64(i)*0.4)
			if i >= n-7 {
				rmssd = lastRMSSD
				rhr = lastRHR
			}
			days = append(days, dayPoint(date, "band", "gen5", 141, map[string]*float64{
				"rmssd": pf(rmssd), "rhr": pf(rhr),
			}))
		}
		return days
	}
	if got := Compute(Input{Days: makeDays(60, 55, 80)}).Autonomic.Pattern; got != "adapted" {
		t.Fatalf("adapted case = %q", got)
	}
	if got := Compute(Input{Days: makeDays(35, 68, 80)}).Autonomic.Pattern; got != "maladaptation_watch" {
		t.Fatalf("maladaptation case = %q", got)
	}
	if got := Compute(Input{Days: makeDays(85, 55, 80)}).Autonomic.Pattern; got != "overload_watch" {
		t.Fatalf("overload case = %q", got)
	}
	if got := Compute(Input{Days: makeDays(60, 55, 15)}).Autonomic.Pattern; got != "calibrating" {
		t.Fatalf("calibrating case = %q", got)
	}
}

func TestWaveBSleepRegularitySRIAndSocialJetlag(t *testing.T) {
	dates := waveDates("2026-01-01", 60)
	days := make([]model.DayPoint, 0, len(dates))
	for _, date := range dates {
		tm, _ := time.Parse("2006-01-02", date)
		offset := 25200.0 // 07:00 wake on work days
		if tm.Weekday() == time.Saturday || tm.Weekday() == time.Sunday {
			offset = 32400.0 // 09:00 wake on free days
		}
		m := map[string]*float64{
			"tst_min": pf(450), "rem_min": pf(99), "deep_min": pf(81),
			"light_min": pf(270), "efficiency": pf(90),
			"sleep_onset_sec": pf(82800), "sleep_offset_sec": pf(offset),
		}
		days = append(days, dayPoint(date, "band", "gen5", 141, m))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	sa := res.SleepArchitecture
	if len(sa.Trend) != 60 {
		t.Fatalf("trend len = %d, want full window 60 (no 30-day cap)", len(sa.Trend))
	}
	if sa.TrendGranularity != "day" {
		t.Fatalf("trendGranularity = %q, want day", sa.TrendGranularity)
	}
	if sa.SRIMethod != "interval" || sa.IntervalSRI == nil || sa.SRIPairs < 7 {
		t.Fatalf("interval SRI missing: %+v", sa)
	}
	if sa.IntervalSRI28d == nil || sa.SRIPairs28d < 21 {
		t.Fatalf("28d interval SRI missing: %+v", sa)
	}
	if sa.SocialJetlagMin == nil || math.Abs(*sa.SocialJetlagMin-60) > 2 {
		t.Fatalf("socialJetlagMin = %v, want ~60", sa.SocialJetlagMin)
	}
	if sa.SocialJetlagFreeNights < 4 || sa.SocialJetlagWorkNights < 10 {
		t.Fatalf("jetlag night counts free=%d work=%d", sa.SocialJetlagFreeNights, sa.SocialJetlagWorkNights)
	}
	if sa.OnsetSdMin == nil || sa.OffsetSdMin == nil {
		t.Fatalf("circular SD missing: onset=%v offset=%v", sa.OnsetSdMin, sa.OffsetSdMin)
	}
	if sa.ConsistencyScore == nil || sa.ConsistencyDays != 28 || sa.ConsistencyCoveragePct == nil || *sa.ConsistencyCoveragePct != 100 {
		t.Fatalf("calendar consistency metadata = %+v", sa)
	}
	if sa.GrossDebt7dMin == nil || sa.NetBalance14dMin == nil || sa.NetBalance28dMin == nil || sa.SleepNeedMin == nil {
		t.Fatalf("sleep balance fields missing: %+v", sa)
	}
	if sa.DeepPct28d == nil || sa.RemPct28d == nil || sa.StageCaveat == "" {
		t.Fatalf("28d stage medians/caveat missing: %+v", sa)
	}
	if sa.Headline == "" || sa.WhatItMeans == "" || sa.WhatToTry == "" {
		t.Fatal("missing sleep narrative")
	}

	// Weekly aggregation once the window exceeds 180 nights.
	longDates := waveDates("2026-01-01", 200)
	longDays := make([]model.DayPoint, 0, len(longDates))
	for _, date := range longDates {
		longDays = append(longDays, dayPoint(date, "band", "gen5", 141, map[string]*float64{
			"tst_min": pf(450), "sleep_onset_sec": pf(82800), "sleep_offset_sec": pf(25200),
		}))
	}
	longRes := Compute(Input{Days: longDays, WindowDays: 0})
	if longRes.SleepArchitecture.TrendGranularity != "week" {
		t.Fatalf("long window granularity = %q, want week", longRes.SleepArchitecture.TrendGranularity)
	}
	if n := len(longRes.SleepArchitecture.Trend); n == 0 || n >= 40 {
		t.Fatalf("weekly trend len = %d, want compact weekly buckets", n)
	}
}

func TestWaveBLoadAnalysisEWMAAndMonotony(t *testing.T) {
	dates := waveDates("2026-01-01", 60)
	days := make([]model.DayPoint, 0, len(dates))
	last7 := []float64{12.0, 11.8, 12.1, 11.9, 12.2, 12.0, 12.0}
	for i, date := range dates {
		strain := 6 + 2*math.Sin(float64(i)*0.8)
		if i >= 53 {
			strain = last7[i-53]
		}
		days = append(days, dayPoint(date, "band", "gen5", 141, map[string]*float64{
			"strain": pf(strain), "readiness": pf(70), "rmssd": pf(60), "rhr": pf(55),
		}))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	la := res.LoadAnalysis
	if la.UncoupledRatio == nil || *la.UncoupledRatio <= 1.3 {
		t.Fatalf("uncoupled ratio = %v, want elevated", la.UncoupledRatio)
	}
	if la.Acute7d == nil || la.Chronic28d == nil {
		t.Fatalf("acute/chronic missing: %+v", la)
	}
	if !la.EWMAWarmupOK || la.EWMAAcute == nil || la.EWMAChronic == nil || la.EWMARatio == nil || la.UncoupledEWMA == nil {
		t.Fatalf("uncoupled EWMA missing: %+v", la)
	}
	if la.Monotony == nil || la.FosterStrain == nil {
		t.Fatalf("monotony/foster strain missing: %+v", la)
	}
	if !la.MonotonyFlagged || la.MonotonyStatus != "above_personal_p75" {
		t.Fatalf("monotony flag = %v status=%q p75=%v", la.MonotonyFlagged, la.MonotonyStatus, la.MonotonyP75)
	}
	if la.WeeklyLoad == nil || la.WeeklyLoadPercentile == nil || la.WeeklyLoadDeltaPct == nil {
		t.Fatalf("weekly load stats missing: %+v", la)
	}
	if len(la.WeeklySeries) == 0 {
		t.Fatal("weeklySeries empty")
	}
	if la.ZonePolarization.Available || la.ZonePolarization.Note == "" || la.HRR.Available || la.VO2Max.Available {
		t.Fatalf("native session status should be honestly unavailable: %+v", la)
	}
	// With populated native session columns, statuses compute.
	sessions := []model.Session{{
		ID: "s1", StartTs: time.Date(2026, 2, 20, 10, 0, 0, 0, time.UTC).Unix(),
		Type: "run", ZoneMinJSON: `{"z1":30,"z3":10,"z4":20}`, HRR: pf(22), VO2MaxEstimate: pf(54),
	}}
	resSess := Compute(Input{Days: days, Sessions: sessions, WindowDays: 0})
	ls := resSess.LoadAnalysis
	if !ls.ZonePolarization.Available || ls.ZonePolarization.LowIntensityMin != 30 || ls.ZonePolarization.HighIntensityMin != 20 {
		t.Fatalf("zone polarization not computed: %+v", ls.ZonePolarization)
	}
	if !ls.HRR.Available || ls.HRR.AvgBpm == nil || *ls.HRR.AvgBpm != 22 {
		t.Fatalf("HRR not computed: %+v", ls.HRR)
	}
	if !ls.VO2Max.Available || ls.VO2Max.Latest == nil || *ls.VO2Max.Latest != 54 {
		t.Fatalf("VO2max not computed: %+v", ls.VO2Max)
	}
}

func TestWaveBAnomalyPersistenceAndAllostaticLoad(t *testing.T) {
	dates := waveDates("2026-01-01", 28)
	days := make([]model.DayPoint, 0, len(dates))
	for i, date := range dates {
		rhr := 55 + 0.3*math.Sin(float64(i))
		rmssd := 60 + 0.5*math.Cos(float64(i))
		resp := 14 + 0.1*math.Sin(float64(i)*0.7)
		readiness := 75 + 0.5*math.Sin(float64(i)*0.5)
		if i >= 25 {
			rhr = 68
			rmssd = 35
			resp = 18
			readiness = 50
		}
		days = append(days, dayPoint(date, "band", "gen5", 141, map[string]*float64{
			"rhr": pf(rhr), "rmssd": pf(rmssd), "resp_rate": pf(resp),
			"readiness": pf(readiness), "skin_temp_z": pf(0), "tst_min": pf(450), "strain": pf(8),
		}))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	if len(res.Anomalies) == 0 {
		t.Fatal("expected anomalies")
	}
	var last *Anomaly
	for i := range res.Anomalies {
		if res.Anomalies[i].Date == dates[27] {
			last = &res.Anomalies[i]
			break
		}
	}
	if last == nil {
		t.Fatalf("last anomaly day missing: %+v", res.Anomalies)
	}
	if !last.Sustained || last.PersistedDays < 2 {
		t.Fatalf("persistence not annotated: sustained=%v persisted=%d", last.Sustained, last.PersistedDays)
	}
	if last.Severity != "alert" {
		t.Fatalf("severity = %q, want alert", last.Severity)
	}
	seen := map[string]bool{}
	for _, sig := range last.Signals {
		seen[sig.Metric] = true
	}
	if !seen["rhr"] || !seen["ln_rmssd"] || !seen["resp_rate"] {
		t.Fatalf("expected robust signals missing: %v", seen)
	}
	al := res.AllostaticLoad
	if al.Score == nil || al.Status == "" || al.WhatItMeans == "" {
		t.Fatalf("allostatic load missing: %+v", al)
	}
	if al.Percentile90d != nil {
		t.Fatalf("percentile should be gated before 90d: %+v", al)
	}
}

func TestWaveBLongitudinalSlopesSeasonalityAndAnnotationImpact(t *testing.T) {
	dates := waveDates("2026-01-01", 400)
	days := make([]model.DayPoint, 0, len(dates))
	for i, date := range dates {
		readiness := 70 + 0.02*float64(i) + 0.3*math.Sin(2*math.Pi*float64(i)/365.0)
		rmssd := 60 + 0.02*float64(i) + 4*math.Sin(2*math.Pi*float64(i)/365.0+1)
		m := map[string]*float64{
			"readiness": pf(readiness), "rmssd": pf(rmssd), "rhr": pf(55),
			"tst_min": pf(450), "strain": pf(8 + math.Sin(float64(i))),
		}
		days = append(days, dayPoint(date, "band", "gen5", 141, m))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	lon := res.Longitudinal
	if len(lon.Regimes) != 1 || lon.Regimes[0].CalibrationTarget != 28 || lon.Regimes[0].Calibrating {
		t.Fatalf("regimes = %+v", lon.Regimes)
	}
	if len(lon.MonthlyCohorts) < 12 {
		t.Fatalf("monthly cohorts len = %d, want >=12", len(lon.MonthlyCohorts))
	}
	if lon.PeriodComparison.Last30dVsPrior30d.CurrentFrom == "" || len(lon.PeriodComparison.Last30dVsPrior30d.Deltas) == 0 {
		t.Fatalf("period comparison missing: %+v", lon.PeriodComparison)
	}
	if lon.PeriodComparison.YearOverYear == nil {
		t.Fatalf("YoY missing for >=365d: %+v", lon.PeriodComparison)
	}
	if len(lon.Slopes) != 5 {
		t.Fatalf("slopes len = %d, want 5", len(lon.Slopes))
	}
	var readinessSlope *SlopeResult
	for i := range lon.Slopes {
		if lon.Slopes[i].Metric == "readiness" {
			readinessSlope = &lon.Slopes[i]
		}
	}
	if readinessSlope == nil || readinessSlope.SlopePerMonth == nil || *readinessSlope.SlopePerMonth <= 0 {
		t.Fatalf("readiness slope = %+v", readinessSlope)
	}
	if readinessSlope.CILow == nil || readinessSlope.CIHigh == nil || readinessSlope.SWCPerMonth == nil || readinessSlope.Interpretation == "" {
		t.Fatalf("slope CI/SWC missing: %+v", readinessSlope)
	}
	if !lon.Seasonality.Available {
		t.Fatalf("seasonality should be available for 400d: %+v", lon.Seasonality)
	}

	short := Compute(Input{Days: days[:40], WindowDays: 0})
	if short.Longitudinal.Seasonality.Available || short.Longitudinal.Seasonality.DaysNeeded != 325 ||
		short.Longitudinal.Seasonality.Note != "Calibrating — needs 12+ months for seasonal decomposition" {
		t.Fatalf("short seasonality = %+v", short.Longitudinal.Seasonality)
	}

	// N-of-1 experiment impact: clear readiness improvement.
	impDates := waveDates("2026-01-01", 60)
	impDays := make([]model.DayPoint, 0, 60)
	changeIdx := 30
	for i, date := range impDates {
		readiness := 70 + 0.1*math.Sin(float64(i))
		if i >= changeIdx {
			readiness = 76 + 0.1*math.Sin(float64(i))
		}
		impDays = append(impDays, dayPoint(date, "band", "gen5", 141, map[string]*float64{
			"readiness": pf(readiness), "rmssd": pf(60 + 0.2*math.Sin(float64(i))),
			"rhr": pf(55), "tst_min": pf(450), "strain": pf(8),
		}))
	}
	ann := model.Annotation{
		ID: "ann1", Date: impDates[changeIdx], EndDate: impDates[changeIdx+14], Category: "experiment", Title: "Sleep block",
	}
	impact := EvaluateAnnotationImpact(impDays, ann)
	if impact.Verdict != "Meaningful improvement above personal noise" {
		t.Fatalf("impact verdict = %q summary=%s", impact.Verdict, impact.Summary)
	}
	mi := impact.Metrics["readiness"]
	if mi.BeforeMean == nil || mi.AfterMean == nil || mi.Delta == nil || *mi.Delta < 5 {
		t.Fatalf("readiness impact = %+v", mi)
	}
	if mi.HedgesG == nil || mi.DeltaSwc == nil || mi.CILow == nil || mi.CIHigh == nil || mi.BeforeN < 7 || mi.AfterN < 7 {
		t.Fatalf("impact stats incomplete: %+v", mi)
	}
	if mi.CILow == nil || *mi.CILow <= 0 {
		t.Fatalf("expected CI above zero: %+v", mi)
	}
	if impact.Summary == "" || impact.RegimeCrossed {
		t.Fatalf("impact summary/regime = %+v", impact)
	}

	// Seam-crossing experiment is flagged cautiously.
	seamDays := append([]model.DayPoint(nil), impDays...)
	for i := changeIdx; i < len(seamDays); i++ {
		seamDays[i].Source = "whoop_export"
		seamDays[i].DeviceFamily = "whoop4"
		seamDays[i].AlgoVersion = 140
	}
	seamImpact := EvaluateAnnotationImpact(seamDays, ann)
	if !seamImpact.RegimeCrossed || seamImpact.Verdict != "Crosses sensor seam — interpret cautiously" {
		t.Fatalf("seam impact = %+v", seamImpact)
	}

	// Too few days.
	tiny := EvaluateAnnotationImpact(impDays[:5], model.Annotation{ID: "a2", Date: impDates[1], Category: "milestone", Title: "Early"})
	if tiny.Verdict != "Not enough days yet" {
		t.Fatalf("tiny verdict = %q", tiny.Verdict)
	}
}

func TestWaveDSleepNeedSanityGuardAndHumanHours(t *testing.T) {
	if got := fmtHoursMin(474); got != "7h 54m" {
		t.Fatalf("fmtHoursMin(474) = %q, want 7h 54m", got)
	}
	if got := fmtHoursMin(80); got != "1h 20m" {
		t.Fatalf("fmtHoursMin(80) = %q, want 1h 20m", got)
	}
	if got := fmtHoursMin(-1940); got != "-32h 20m" {
		t.Fatalf("fmtHoursMin(-1940) = %q, want -32h 20m", got)
	}
	if got := fmtHoursMin(480); got != "8h" {
		t.Fatalf("fmtHoursMin(480) = %q, want 8h", got)
	}

	// Sparse, out-of-range sleep_need_min nights must not set the sleep need.
	dates := waveDates("2026-01-01", 28)
	days := make([]model.DayPoint, 0, len(dates))
	for i, date := range dates {
		m := map[string]*float64{"tst_min": pf(474)}
		if i >= 25 {
			m["sleep_need_min"] = pf(615) // only 3 nights, unrealistic 10h 15m
		}
		days = append(days, dayPoint(date, "band", "gen5", 147, m))
	}
	res := Compute(Input{Days: days, WindowDays: 0})
	sa := res.SleepArchitecture
	if sa.SleepNeedMin == nil || math.Abs(*sa.SleepNeedMin-474) > 0.01 || sa.SleepNeedSource != "personal_28d_median" {
		t.Fatalf("need = %v source=%q, want 474 personal_28d_median", sa.SleepNeedMin, sa.SleepNeedSource)
	}
	if sa.GrossDebt7dMin == nil || math.Abs(*sa.GrossDebt7dMin) > 0.01 || sa.NetBalance28dMin == nil || math.Abs(*sa.NetBalance28dMin) > 0.01 {
		t.Fatalf("bogus sleep balance from 615 need: debt7d=%v net28d=%v", sa.GrossDebt7dMin, sa.NetBalance28dMin)
	}
	if sa.Headline != "Average sleep is 7h 54m per night" {
		t.Fatalf("headline = %q", sa.Headline)
	}
	for _, text := range []string{sa.Headline, sa.WhatItMeans, sa.WhatToTry, sa.Evidence} {
		if strings.Contains(text, "minutes") || strings.Contains(text, "474") {
			t.Fatalf("sleep copy leaked raw minutes: %q", text)
		}
	}
	if !strings.Contains(sa.WhatItMeans, "7h 54m") {
		t.Fatalf("whatItMeans missing human duration: %q", sa.WhatItMeans)
	}
	if words := len(strings.Fields(sa.WhatItMeans)); words > 45 {
		t.Fatalf("whatItMeans too long (%d words): %q", words, sa.WhatItMeans)
	}
	if strings.Count(strings.TrimSpace(sa.WhatToTry), ".") != 1 {
		t.Fatalf("whatToTry should be one sentence: %q", sa.WhatToTry)
	}

	// A dense series whose median is out of range is still rejected; the debt
	// card then uses the personal median need and human hours.
	denseDates := waveDates("2026-01-01", 35)
	dense := make([]model.DayPoint, 0, len(denseDates))
	for i, date := range denseDates {
		tst := 474.0
		if i >= 28 {
			tst = 394
		}
		m := map[string]*float64{"tst_min": pf(tst)}
		if i >= 21 {
			m["sleep_need_min"] = pf(615) // 14 valid nights, but unrealistic median
		}
		dense = append(dense, dayPoint(date, "band", "gen5", 147, m))
	}
	resDense := Compute(Input{Days: dense, WindowDays: 0})
	saDense := resDense.SleepArchitecture
	if saDense.SleepNeedSource != "personal_28d_median" || saDense.SleepNeedMin == nil || math.Abs(*saDense.SleepNeedMin-474) > 0.01 {
		t.Fatalf("dense out-of-range need = %v source=%q, want 474 personal_28d_median", saDense.SleepNeedMin, saDense.SleepNeedSource)
	}
	if saDense.GrossDebt7dMin == nil || math.Abs(*saDense.GrossDebt7dMin-560) > 0.01 {
		t.Fatalf("7d debt = %v, want 560", saDense.GrossDebt7dMin)
	}
	if saDense.NetBalance28dMin == nil || math.Abs(*saDense.NetBalance28dMin+560) > 0.01 {
		t.Fatalf("28d net balance = %v, want -560 (not bogus multi-day debt)", saDense.NetBalance28dMin)
	}
	if !strings.Contains(saDense.WhatItMeans, "9h 20m") || strings.Contains(saDense.WhatItMeans, "minutes") {
		t.Fatalf("sleep narrative not human hours: %q", saDense.WhatItMeans)
	}
	var debtCard *InsightCard
	for i := range resDense.Cards {
		if resDense.Cards[i].ID == "sleep-debt" {
			debtCard = &resDense.Cards[i]
			break
		}
	}
	if debtCard == nil {
		t.Fatal("missing sleep-debt card")
	}
	if !strings.HasPrefix(debtCard.Title, "9h 20m of sleep debt over 7 days") {
		t.Fatalf("sleep-debt title = %q", debtCard.Title)
	}
	if !strings.Contains(debtCard.Detail, "personal 28-day median sleep of 7h 54m") || strings.Contains(debtCard.Detail, "480") {
		t.Fatalf("sleep-debt detail does not match resolved need: %q", debtCard.Detail)
	}
	if strings.Contains(debtCard.Evidence, "minutes") || strings.Contains(debtCard.WhatItMeans, "minutes") || strings.Contains(debtCard.WhatToTry, "minutes") {
		t.Fatalf("sleep-debt card leaked raw minutes: %+v", debtCard)
	}

	// A dense in-range series is trusted, while short histories fall back to 8h.
	trustDates := waveDates("2026-01-01", 20)
	trusted := make([]model.DayPoint, 0, len(trustDates))
	short := make([]model.DayPoint, 0, 10)
	for i, date := range trustDates {
		m := map[string]*float64{"tst_min": pf(450)}
		if i >= 6 {
			m["sleep_need_min"] = pf(420)
		}
		trusted = append(trusted, dayPoint(date, "band", "gen5", 147, m))
		if i < 10 {
			short = append(short, dayPoint(date, "band", "gen5", 147, map[string]*float64{"tst_min": pf(450)}))
		}
	}
	resTrusted := Compute(Input{Days: trusted, WindowDays: 0})
	if resTrusted.SleepArchitecture.SleepNeedSource != "sleep_need_min" || math.Abs(*resTrusted.SleepArchitecture.SleepNeedMin-420) > 0.01 {
		t.Fatalf("in-range sleep_need_min not used: %+v", resTrusted.SleepArchitecture)
	}
	resShort := Compute(Input{Days: short, WindowDays: 0})
	if resShort.SleepArchitecture.SleepNeedSource != "default_8h" || math.Abs(*resShort.SleepArchitecture.SleepNeedMin-480) > 0.01 {
		t.Fatalf("short history need = %v source=%q, want 480 default_8h", resShort.SleepArchitecture.SleepNeedMin, resShort.SleepArchitecture.SleepNeedSource)
	}
}

func waveAnomalyDays(n int, anomalyIdxs map[int]bool, jetlag bool) []model.DayPoint {
	dates := waveDates("2026-01-01", n)
	days := make([]model.DayPoint, 0, n)
	for i, date := range dates {
		rhr := 55 + 0.3*math.Sin(float64(i))
		rmssd := 60 + 0.5*math.Cos(float64(i))
		resp := 14 + 0.1*math.Sin(float64(i)*0.7)
		readiness := 75 + 0.5*math.Sin(float64(i)*0.5)
		if anomalyIdxs[i] {
			rhr, rmssd, resp, readiness = 68, 35, 18, 50
		}
		m := map[string]*float64{
			"rhr": pf(rhr), "rmssd": pf(rmssd), "resp_rate": pf(resp),
			"readiness": pf(readiness), "skin_temp_z": pf(0), "tst_min": pf(450), "strain": pf(8),
		}
		if jetlag {
			tm, _ := time.Parse("2006-01-02", date)
			offset := 25200.0
			if tm.Weekday() == time.Saturday || tm.Weekday() == time.Sunday {
				offset = 32400.0
			}
			m["sleep_onset_sec"] = pf(82800)
			m["sleep_offset_sec"] = pf(offset)
		}
		days = append(days, dayPoint(date, "band", "gen5", 141, m))
	}
	return days
}

func TestWaveDAnomalyRecencyAndCardCopy(t *testing.T) {
	// Stale anomaly (>3 days old): past-tense info card, ranked after active patterns.
	staleDays := waveAnomalyDays(28, map[int]bool{21: true}, true)
	staleRes := Compute(Input{Days: staleDays, WindowDays: 0})
	var stale *Anomaly
	for i := range staleRes.Anomalies {
		if staleRes.Anomalies[i].Date == staleDays[21].Date {
			stale = &staleRes.Anomalies[i]
			break
		}
	}
	if stale == nil {
		t.Fatalf("stale anomaly missing: %+v", staleRes.Anomalies)
	}
	if stale.Recent || stale.DaysAgo != 6 || stale.Severity != "info" {
		t.Fatalf("stale anomaly = recent:%v daysAgo:%d severity:%q, want false/6/info", stale.Recent, stale.DaysAgo, stale.Severity)
	}
	staleIdx, socialIdx := -1, -1
	var staleCard InsightCard
	for i := range staleRes.Cards {
		if staleRes.Cards[i].ID == "anomaly-latest" {
			staleIdx = i
			staleCard = staleRes.Cards[i]
		}
		if staleRes.Cards[i].ID == "social-jetlag" {
			socialIdx = i
		}
	}
	if staleIdx < 0 {
		t.Fatalf("stale anomaly card missing: %+v", staleRes.Cards)
	}
	if staleCard.Severity != "info" || staleCard.Recent {
		t.Fatalf("stale card severity=%q recent=%v, want info/false", staleCard.Severity, staleCard.Recent)
	}
	wantTitle := "Past recovery dip on " + staleDays[21].Date + " (6 days ago)"
	if staleCard.Title != wantTitle {
		t.Fatalf("stale title = %q, want %q", staleCard.Title, wantTitle)
	}
	if !strings.Contains(staleCard.WhatItMeans, "Recovery metrics moved away from baseline on that day") ||
		!strings.Contains(staleCard.WhatToTry, "Tag what happened around that date") {
		t.Fatalf("stale copy not past-tense/historical: %+v", staleCard)
	}
	if strings.Contains(staleCard.WhatToTry, "Take it easier today") {
		t.Fatalf("stale card kept urgent present-tense advice: %q", staleCard.WhatToTry)
	}
	if socialIdx >= 0 && staleIdx < socialIdx {
		t.Fatalf("historical anomaly card ranked before active social-jetlag card: stale=%d social=%d", staleIdx, socialIdx)
	}

	// Recent anomaly (<=3 days old) keeps urgent alert/warning copy and ranks first.
	recentDays := waveAnomalyDays(28, map[int]bool{27: true}, false)
	recentRes := Compute(Input{Days: recentDays, WindowDays: 0})
	var recent *Anomaly
	for i := range recentRes.Anomalies {
		if recentRes.Anomalies[i].Date == recentDays[27].Date {
			recent = &recentRes.Anomalies[i]
			break
		}
	}
	if recent == nil {
		t.Fatalf("recent anomaly missing: %+v", recentRes.Anomalies)
	}
	if !recent.Recent || recent.DaysAgo != 0 || recent.Severity != "alert" {
		t.Fatalf("recent anomaly = recent:%v daysAgo:%d severity:%q, want true/0/alert", recent.Recent, recent.DaysAgo, recent.Severity)
	}
	recentIdx := -1
	var recentCard InsightCard
	for i := range recentRes.Cards {
		if recentRes.Cards[i].ID == "anomaly-latest" {
			recentIdx = i
			recentCard = recentRes.Cards[i]
			break
		}
	}
	if recentIdx < 0 {
		t.Fatalf("recent anomaly card missing: %+v", recentRes.Cards)
	}
	if recentIdx != 0 || !recentCard.Recent || (recentCard.Severity != "alert" && recentCard.Severity != "warning") {
		t.Fatalf("recent card not prioritised urgent: idx=%d card=%+v", recentIdx, recentCard)
	}
	if !strings.Contains(recentCard.Title, "Recovery signals diverged") ||
		!strings.Contains(recentCard.WhatToTry, "Take it easier over the next 2–3 days") {
		t.Fatalf("recent card copy not present-tense/actionable: %+v", recentCard)
	}
}

func TestWaveDPlainEnglishAutonomicAndLoadCopy(t *testing.T) {
	makeAutonomicDays := func(lastRMSSD, lastRHR float64, n int) []model.DayPoint {
		dates := waveDates("2026-01-01", n)
		days := make([]model.DayPoint, 0, n)
		for i, date := range dates {
			rmssd := 60 + 2*math.Sin(float64(i)*0.5)
			rhr := 55 + 0.5*math.Cos(float64(i)*0.4)
			if i >= n-7 {
				rmssd = lastRMSSD
				rhr = lastRHR
			}
			days = append(days, dayPoint(date, "band", "gen5", 141, map[string]*float64{
				"rmssd": pf(rmssd), "rhr": pf(rhr),
			}))
		}
		return days
	}
	autonomicCases := [][]model.DayPoint{
		makeAutonomicDays(60, 55, 80),
		makeAutonomicDays(35, 68, 80),
		makeAutonomicDays(85, 55, 80),
		makeAutonomicDays(60, 55, 15),
	}
	for _, days := range autonomicCases {
		a := Compute(Input{Days: days, WindowDays: 0}).Autonomic
		if words := len(strings.Fields(a.WhatItMeans)); words > 40 {
			t.Fatalf("autonomic pattern %q whatItMeans too long (%d words): %q", a.Pattern, words, a.WhatItMeans)
		}
		if strings.Count(strings.TrimSpace(a.WhatToTry), ".") != 1 {
			t.Fatalf("autonomic pattern %q whatToTry should be one sentence: %q", a.Pattern, a.WhatToTry)
		}
		for _, jargon := range []string{"lnRMSSD", "CV7", "SWC", "EWMA", "Foster"} {
			if strings.Contains(a.Headline, jargon) || strings.Contains(a.WhatItMeans, jargon) {
				t.Fatalf("autonomic %q leaks jargon %q: %q / %q", a.Pattern, jargon, a.Headline, a.WhatItMeans)
			}
		}
	}

	dates := waveDates("2026-01-01", 60)
	loadDays := make([]model.DayPoint, 0, len(dates))
	last7 := []float64{12.0, 11.8, 12.1, 11.9, 12.2, 12.0, 12.0}
	for i, date := range dates {
		strain := 6 + 2*math.Sin(float64(i)*0.8)
		if i >= 53 {
			strain = last7[i-53]
		}
		loadDays = append(loadDays, dayPoint(date, "band", "gen5", 141, map[string]*float64{
			"strain": pf(strain), "readiness": pf(70), "rmssd": pf(60), "rhr": pf(55),
		}))
	}
	la := Compute(Input{Days: loadDays, WindowDays: 0}).LoadAnalysis
	if words := len(strings.Fields(la.WhatItMeans)); words > 40 {
		t.Fatalf("load whatItMeans too long (%d words): %q", words, la.WhatItMeans)
	}
	if strings.Count(strings.TrimSpace(la.WhatToTry), ".") != 1 {
		t.Fatalf("load whatToTry should be one sentence: %q", la.WhatToTry)
	}
	for _, jargon := range []string{"EWMA", "Foster", "monoton", "acute strain", "uncoupled"} {
		if strings.Contains(strings.ToLower(la.Headline), strings.ToLower(jargon)) ||
			strings.Contains(strings.ToLower(la.WhatItMeans), strings.ToLower(jargon)) {
			t.Fatalf("load copy leaks jargon %q: %q / %q", jargon, la.Headline, la.WhatItMeans)
		}
	}
}

func TestWaveBOfflineReportAndPromptBundle(t *testing.T) {
	ctx := context.Background()
	svc, st := newAITestService(t)
	days, _ := testDossierDays()
	days[39].Metrics["sleep_onset_sec"] = pf(82800)
	days[39].Metrics["sleep_offset_sec"] = pf(25200)
	res := Compute(Input{Days: days, WindowDays: 40, Now: time.Date(2026, 2, 10, 0, 0, 0, 0, time.UTC)})

	bundle := BuildPromptBundle(res, days, "quarterly_review", "What changed over the last 90 days?")
	if !strings.Contains(bundle.PromptMarkdown, "DETERMINISTIC DOSSIER") ||
		!strings.Contains(bundle.PromptMarkdown, "90-Day / Longitudinal Review") ||
		!strings.Contains(bundle.PromptMarkdown, "What changed over the last 90 days?") {
		t.Fatalf("prompt bundle markdown incomplete:\n%s", bundle.PromptMarkdown)
	}
	if bundle.Dossier.RecentDays == nil || len(bundle.Dossier.RecentDays) > 14 {
		t.Fatalf("recentDays = %d", len(bundle.Dossier.RecentDays))
	}
	if bundle.Dossier.AllSeams == nil || bundle.Dossier.Regimes == nil ||
		bundle.Dossier.WeeklyCohorts == nil || bundle.Dossier.MonthlyCohorts == nil ||
		bundle.Dossier.Slopes == nil || bundle.Dossier.Annotations == nil ||
		bundle.Dossier.SessionSummaryByMonth == nil {
		t.Fatal("dossier longitudinal slices must be non-nil")
	}
	if len(bundle.Dossier.AllSeams) == 0 {
		t.Fatal("allSeams missing full-window seam")
	}
	if bundle.SummaryStats == nil || bundle.SummaryStats["windowDays"] == nil {
		t.Fatalf("summaryStats = %+v", bundle.SummaryStats)
	}
	raw, _ := json.Marshal(bundle)
	if strings.Contains(string(raw), `"weeklyCohorts":null`) || strings.Contains(string(raw), `"recentDays":null`) {
		t.Fatalf("bundle marshaled null slices: %s", raw)
	}

	report, err := svc.GenerateOfflineReport(ctx, "executive", 40, "Focus on recovery", res, days)
	if err != nil {
		t.Fatal(err)
	}
	if report.Provider != "offline" || report.Model != "deterministic-v2" || report.Question != "Focus on recovery" {
		t.Fatalf("offline report = %+v", report)
	}
	for _, heading := range []string{
		"The Bottom Line", "What It Means For You", "Multi-Month Trajectory & Regimes",
		"Practical Next Steps", "Honest Data & Sensor Notes",
	} {
		if !strings.Contains(report.Markdown, heading) {
			t.Errorf("offline markdown missing section %q", heading)
		}
	}
	if report.Summary == "" || report.Markdown == "" {
		t.Fatal("offline report empty")
	}
	stored, err := st.ListAIReports(ctx)
	if err != nil || len(stored) != 1 || stored[0].Provider != "offline" {
		t.Fatalf("stored offline reports = %+v, %v", stored, err)
	}

	for _, preset := range []string{"quarterly_review", "sleep_circadian", "seasonality_drift", "experiment_review"} {
		r, err := svc.GenerateOfflineReport(ctx, preset, 40, "", res, days)
		if err != nil {
			t.Fatalf("offline preset %s: %v", preset, err)
		}
		if r.Provider != "offline" || r.Model != "deterministic-v2" || r.Title == "" {
			t.Fatalf("offline preset %s report = %+v", preset, r)
		}
	}
	if _, err := svc.GenerateOfflineReport(ctx, "custom", 40, "   ", res, days); err == nil {
		t.Fatal("custom offline without question should fail")
	}
	if _, err := svc.GenerateOfflineReport(ctx, "nope", 40, "", res, days); err == nil {
		t.Fatal("unknown offline preset should fail")
	}
}
