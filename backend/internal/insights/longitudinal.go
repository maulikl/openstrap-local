package insights

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"openstrap-local/internal/model"
)

// RegimeSummary summarizes one provenance regime.
type RegimeSummary struct {
	Source            string   `json:"source"`
	DeviceFamily      string   `json:"deviceFamily"`
	AlgoVersion       int64    `json:"algoVersion"`
	Days              int      `json:"days"`
	From              string   `json:"from"`
	To                string   `json:"to"`
	Calibrating       bool     `json:"calibrating"`
	CalibrationTarget int      `json:"calibrationTarget"`
	Readiness         *float64 `json:"readiness"`
	ReadinessMean     *float64 `json:"readinessMean"`
	ReadinessMedian   *float64 `json:"readinessMedian"`
	RMSSD             *float64 `json:"rmssd"`
	RMSSDMean         *float64 `json:"rmssdMean"`
	RMSSDMedian       *float64 `json:"rmssdMedian"`
	RHR               *float64 `json:"rhr"`
	RHRMean           *float64 `json:"rhrMean"`
	RHRMedian         *float64 `json:"rhrMedian"`
	TstMin            *float64 `json:"tstMin"`
	TstMinMean        *float64 `json:"tstMinMean"`
	TstMinMedian      *float64 `json:"tstMinMedian"`
	Strain            *float64 `json:"strain"`
	StrainMean        *float64 `json:"strainMean"`
	StrainMedian      *float64 `json:"strainMedian"`
}

// MonthlyCohort is one monthly longitudinal rollup row.
type MonthlyCohort struct {
	Month       string   `json:"month"`
	Days        int      `json:"days"`
	CoveragePct *float64 `json:"coveragePct"`
	Readiness   *float64 `json:"readiness"`
	RMSSD       *float64 `json:"rmssd"`
	RHR         *float64 `json:"rhr"`
	TstMin      *float64 `json:"tstMin"`
	Strain      *float64 `json:"strain"`
	SRI         *float64 `json:"sri"`
	Sessions    int      `json:"sessions"`
	SessionMin  *float64 `json:"sessionMin"`
}

// WeeklyCohort is one weekly longitudinal rollup row.
type WeeklyCohort struct {
	Week        string   `json:"week"`
	StartDate   string   `json:"startDate"`
	EndDate     string   `json:"endDate"`
	Days        int      `json:"days"`
	CoveragePct *float64 `json:"coveragePct"`
	Readiness   *float64 `json:"readiness"`
	RMSSD       *float64 `json:"rmssd"`
	RHR         *float64 `json:"rhr"`
	TstMin      *float64 `json:"tstMin"`
	Strain      *float64 `json:"strain"`
	SRI         *float64 `json:"sri"`
	Sessions    int      `json:"sessions"`
	SessionMin  *float64 `json:"sessionMin"`
}

// CohortRow is the /cohorts API row shape.
type CohortRow struct {
	Period      string   `json:"period"`
	Week        string   `json:"week,omitempty"`
	Month       string   `json:"month,omitempty"`
	StartDate   string   `json:"startDate"`
	EndDate     string   `json:"endDate"`
	Days        int      `json:"days"`
	CoveragePct *float64 `json:"coveragePct"`
	Readiness   *float64 `json:"readiness"`
	RMSSD       *float64 `json:"rmssd"`
	RHR         *float64 `json:"rhr"`
	TstMin      *float64 `json:"tstMin"`
	Strain      *float64 `json:"strain"`
	SRI         *float64 `json:"sri"`
	Sessions    int      `json:"sessions"`
	SessionMin  *float64 `json:"sessionMin"`
}

// PeriodWindowDelta compares two adjacent (or year-over-year) periods.
type PeriodWindowDelta struct {
	Label       string              `json:"label"`
	CurrentFrom string              `json:"currentFrom"`
	CurrentTo   string              `json:"currentTo"`
	PriorFrom   string              `json:"priorFrom"`
	PriorTo     string              `json:"priorTo"`
	CurrentDays int                 `json:"currentDays"`
	PriorDays   int                 `json:"priorDays"`
	Readiness   *float64            `json:"readiness"`
	RMSSD       *float64            `json:"rmssd"`
	RHR         *float64            `json:"rhr"`
	TstMin      *float64            `json:"tstMin"`
	Strain      *float64            `json:"strain"`
	Deltas      map[string]*float64 `json:"deltas"`
	PctDeltas   map[string]*float64 `json:"pctDeltas"`
	Note        string              `json:"note"`
}

// PeriodComparison holds 30d, 90d and optional year-over-year deltas.
type PeriodComparison struct {
	Last30dVsPrior30d PeriodWindowDelta  `json:"last30dVsPrior30d"`
	Last90dVsPrior90d PeriodWindowDelta  `json:"last90dVsPrior90d"`
	Last30d           PeriodWindowDelta  `json:"last30d"`
	Last90d           PeriodWindowDelta  `json:"last90d"`
	YearOverYear      *PeriodWindowDelta `json:"yearOverYear,omitempty"`
	YoY               *PeriodWindowDelta `json:"yoy,omitempty"`
	Days              int                `json:"days"`
	Note              string             `json:"note"`
}

// SlopeResult is one Theil-Sen trend estimate with bootstrap CI.
type SlopeResult struct {
	Metric         string   `json:"metric"`
	SlopePerMonth  *float64 `json:"slopePerMonth"`
	CILow          *float64 `json:"ciLow"`
	CIHigh         *float64 `json:"ciHigh"`
	SWCPerMonth    *float64 `json:"swcPerMonth"`
	N              int      `json:"n"`
	Meaningful     bool     `json:"meaningful"`
	Interpretation string   `json:"interpretation"`
}

// Seasonality reports annual harmonic decomposition availability and fit.
type Seasonality struct {
	Available     bool     `json:"available"`
	DaysNeeded    int      `json:"daysNeeded"`
	Note          string   `json:"note"`
	Metric        string   `json:"metric,omitempty"`
	Amplitude     *float64 `json:"amplitude,omitempty"`
	Phase         *float64 `json:"phase,omitempty"`
	PeakDayOfYear *float64 `json:"peakDayOfYear,omitempty"`
	R2            *float64 `json:"r2,omitempty"`
}

// LongitudinalSummary is the multi-month architecture block.
type LongitudinalSummary struct {
	Regimes          []RegimeSummary  `json:"regimes"`
	MonthlyCohorts   []MonthlyCohort  `json:"monthlyCohorts"`
	PeriodComparison PeriodComparison `json:"periodComparison"`
	Slopes           []SlopeResult    `json:"slopes"`
	Seasonality      Seasonality      `json:"seasonality"`
}

func computeRegimeSummaries(days []model.DayPoint) []RegimeSummary {
	type acc struct {
		key  regimeKey
		days int
		from string
		to   string
		vals map[string][]float64
	}
	groups := map[regimeKey]*acc{}
	var order []regimeKey
	for _, d := range days {
		if !usableDay(d) {
			continue
		}
		k := regimeOf(d)
		a := groups[k]
		if a == nil {
			a = &acc{key: k, vals: map[string][]float64{}}
			groups[k] = a
			order = append(order, k)
		}
		a.days++
		if a.from == "" || d.Date < a.from {
			a.from = d.Date
		}
		if a.to == "" || d.Date > a.to {
			a.to = d.Date
		}
		for _, m := range []string{"readiness", "rmssd", "rhr", "tst_min", "strain"} {
			if v := metricValue(d, m); v != nil {
				a.vals[m] = append(a.vals[m], *v)
			}
		}
	}
	sort.SliceStable(order, func(i, j int) bool {
		ai, aj := groups[order[i]], groups[order[j]]
		if ai.from != aj.from {
			return ai.from < aj.from
		}
		return regimeLabel(order[i]) < regimeLabel(order[j])
	})
	out := make([]RegimeSummary, 0, len(order))
	for _, k := range order {
		a := groups[k]
		readinessMean := meanPtr(a.vals["readiness"])
		rmssdMean := meanPtr(a.vals["rmssd"])
		rhrMean := meanPtr(a.vals["rhr"])
		tstMean := meanPtr(a.vals["tst_min"])
		strainMean := meanPtr(a.vals["strain"])
		out = append(out, RegimeSummary{
			Source: k.Source, DeviceFamily: k.DeviceFamily, AlgoVersion: k.AlgoVersion,
			Days: a.days, From: a.from, To: a.to,
			Calibrating: a.days < 28, CalibrationTarget: 28,
			Readiness: readinessMean, ReadinessMean: readinessMean, ReadinessMedian: medianPtr(a.vals["readiness"]),
			RMSSD: rmssdMean, RMSSDMean: rmssdMean, RMSSDMedian: medianPtr(a.vals["rmssd"]),
			RHR: rhrMean, RHRMean: rhrMean, RHRMedian: medianPtr(a.vals["rhr"]),
			TstMin: tstMean, TstMinMean: tstMean, TstMinMedian: medianPtr(a.vals["tst_min"]),
			Strain: strainMean, StrainMean: strainMean, StrainMedian: medianPtr(a.vals["strain"]),
		})
	}
	return out
}

// ComputeRegimeSummaries is the exported helper used by API trend endpoints.
func ComputeRegimeSummaries(days []model.DayPoint) []RegimeSummary {
	out := computeRegimeSummaries(days)
	if out == nil {
		return []RegimeSummary{}
	}
	return out
}

func computeMonthlyCohorts(days, view []model.DayPoint, sessions []model.Session, tzOffsetMin int) []MonthlyCohort {
	cal := buildCalendar(days)
	type acc struct {
		month string
		days  []model.DayPoint
	}
	groups := map[string]*acc{}
	var keys []string
	for _, d := range view {
		if len(d.Date) < 7 {
			continue
		}
		month := d.Date[:7]
		a := groups[month]
		if a == nil {
			a = &acc{month: month}
			groups[month] = a
			keys = append(keys, month)
		}
		a.days = append(a.days, d)
	}
	sort.Strings(keys)
	sessByMonth := map[string][]model.Session{}
	for _, s := range sessions {
		date := utcDateFromUnix(s.StartTs, tzOffsetMin)
		if len(date) >= 7 {
			sessByMonth[date[:7]] = append(sessByMonth[date[:7]], s)
		}
	}
	out := make([]MonthlyCohort, 0, len(keys))
	for _, month := range keys {
		a := groups[month]
		var readiness, rmssd, rhr, tst, strain []float64
		viewDates := make(map[string]bool, len(a.days))
		for _, d := range a.days {
			viewDates[d.Date] = true
			if v := metricValue(d, "readiness"); v != nil {
				readiness = append(readiness, *v)
			}
			if v := metricValue(d, "rmssd"); v != nil {
				rmssd = append(rmssd, *v)
			}
			if v := metricValue(d, "rhr"); v != nil {
				rhr = append(rhr, *v)
			}
			if v := metricValue(d, "tst_min"); v != nil {
				tst = append(tst, *v)
			}
			if v := metricValue(d, "strain"); v != nil {
				strain = append(strain, *v)
			}
		}
		calDays := daysInMonth(month)
		cov := 0.0
		if calDays > 0 {
			cov = float64(len(a.days)) / float64(calDays) * 100
		}
		sri := monthlySRI(a.days, cal)
		sess := sessByMonth[month]
		var sessMin *float64
		if len(sess) > 0 {
			var total float64
			haveDur := false
			for _, s := range sess {
				if s.DurationMin != nil {
					total += *s.DurationMin
					haveDur = true
				}
			}
			if haveDur {
				sessMin = ptr(total)
			}
		}
		_ = viewDates
		out = append(out, MonthlyCohort{
			Month: month, Days: len(a.days), CoveragePct: ptr(cov),
			Readiness: meanPtr(readiness), RMSSD: meanPtr(rmssd), RHR: meanPtr(rhr),
			TstMin: meanPtr(tst), Strain: meanPtr(strain), SRI: sri,
			Sessions: len(sess), SessionMin: sessMin,
		})
	}
	return out
}

func computeWeeklyCohorts(days, view []model.DayPoint, sessions []model.Session, tzOffsetMin int) []WeeklyCohort {
	cal := buildCalendar(days)
	type acc struct {
		start, end string
		days       []model.DayPoint
	}
	groups := map[string]*acc{}
	var keys []string
	for _, d := range view {
		t, ok := parseDate(d.Date)
		if !ok {
			continue
		}
		wd := int(t.Weekday())
		if wd == 0 {
			wd = 7
		}
		monday := t.AddDate(0, 0, -(wd - 1))
		key := monday.Format("2006-01-02")
		a := groups[key]
		if a == nil {
			a = &acc{start: key, end: monday.AddDate(0, 0, 6).Format("2006-01-02")}
			groups[key] = a
			keys = append(keys, key)
		}
		a.days = append(a.days, d)
	}
	sort.Strings(keys)
	type sessAcc struct {
		n   int
		min float64
		has bool
	}
	sessByWeek := map[string]*sessAcc{}
	for _, s := range sessions {
		date := utcDateFromUnix(s.StartTs, tzOffsetMin)
		t, ok := parseDate(date)
		if !ok {
			continue
		}
		wd := int(t.Weekday())
		if wd == 0 {
			wd = 7
		}
		key := t.AddDate(0, 0, -(wd - 1)).Format("2006-01-02")
		sa := sessByWeek[key]
		if sa == nil {
			sa = &sessAcc{}
			sessByWeek[key] = sa
		}
		sa.n++
		if s.DurationMin != nil {
			sa.min += *s.DurationMin
			sa.has = true
		}
	}
	out := make([]WeeklyCohort, 0, len(keys))
	for _, key := range keys {
		a := groups[key]
		var readiness, rmssd, rhr, tst, strain []float64
		for _, d := range a.days {
			if v := metricValue(d, "readiness"); v != nil {
				readiness = append(readiness, *v)
			}
			if v := metricValue(d, "rmssd"); v != nil {
				rmssd = append(rmssd, *v)
			}
			if v := metricValue(d, "rhr"); v != nil {
				rhr = append(rhr, *v)
			}
			if v := metricValue(d, "tst_min"); v != nil {
				tst = append(tst, *v)
			}
			if v := metricValue(d, "strain"); v != nil {
				strain = append(strain, *v)
			}
		}
		cov := float64(len(a.days)) / 7.0 * 100
		if cov > 100 {
			cov = 100
		}
		var sessMin *float64
		nSess := 0
		if sa := sessByWeek[key]; sa != nil {
			nSess = sa.n
			if sa.has {
				sessMin = ptr(sa.min)
			}
		}
		out = append(out, WeeklyCohort{
			Week: key, StartDate: a.start, EndDate: a.end, Days: len(a.days),
			CoveragePct: ptr(cov), Readiness: meanPtr(readiness), RMSSD: meanPtr(rmssd),
			RHR: meanPtr(rhr), TstMin: meanPtr(tst), Strain: meanPtr(strain),
			SRI: monthlySRI(a.days, cal), Sessions: nSess, SessionMin: sessMin,
		})
	}
	return out
}

func monthlySRI(monthDays []model.DayPoint, cal map[string]model.DayPoint) *float64 {
	seen := make(map[string]bool, len(monthDays))
	for _, d := range monthDays {
		seen[d.Date] = true
	}
	var pairs []float64
	for _, d := range monthDays {
		if !usableDay(d) {
			continue
		}
		next := dateAdd(d.Date, 1)
		if !seen[next] {
			continue
		}
		nd, ok := cal[next]
		if !ok || !usableDay(nd) {
			continue
		}
		o1, f1 := metricValue(d, "sleep_onset_sec"), metricValue(d, "sleep_offset_sec")
		o2, f2 := metricValue(nd, "sleep_onset_sec"), metricValue(nd, "sleep_offset_sec")
		if o1 == nil || f1 == nil || o2 == nil || f2 == nil {
			continue
		}
		pairs = append(pairs, intervalPairSRI(*o1, *f1, *o2, *f2))
	}
	if len(pairs) == 0 {
		return nil
	}
	return meanPtr(pairs)
}

func daysInMonth(month string) int {
	t, err := time.Parse("2006-01", month)
	if err != nil {
		return 0
	}
	return t.AddDate(0, 1, -1).Day()
}

func computePeriodComparison(days, view []model.DayPoint, tzOffsetMin int) PeriodComparison {
	out := PeriodComparison{
		Last30dVsPrior30d: PeriodWindowDelta{Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{}},
		Last90dVsPrior90d: PeriodWindowDelta{Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{}},
	}
	if len(view) == 0 {
		out.Note = "No data in this window yet."
		return out
	}
	cal := buildCalendar(days)
	latest := view[len(view)-1].Date
	out.Days = len(view)
	out.Last30dVsPrior30d = periodDelta(cal, latest, 30, "Last 30 days vs prior 30 days")
	out.Last90dVsPrior90d = periodDelta(cal, latest, 90, "Last 90 days vs prior 90 days")
	out.Last30d = out.Last30dVsPrior30d
	out.Last90d = out.Last90dVsPrior90d
	span := daysBetween(view[0].Date, latest) + 1
	if len(days) >= 365 || span >= 365 {
		// Same calendar month one year earlier.
		curMonth := latest[:7]
		t, _ := time.Parse("2006-01", curMonth)
		priorMonth := t.AddDate(-1, 0, 0).Format("2006-01")
		curVals := monthMetricMeans(cal, curMonth)
		priorVals := monthMetricMeans(cal, priorMonth)
		delta := PeriodWindowDelta{
			Label: "Same month year over year", CurrentFrom: curMonth + "-01",
			PriorFrom: priorMonth + "-01", Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{},
		}
		delta.CurrentDays = len(calendarDates(curMonth+"-01", lastDayOfMonth(curMonth)))
		delta.PriorDays = len(calendarDates(priorMonth+"-01", lastDayOfMonth(priorMonth)))
		delta.CurrentTo = lastDayOfMonth(curMonth)
		delta.PriorTo = lastDayOfMonth(priorMonth)
		for _, m := range []string{"readiness", "rmssd", "rhr", "tst_min", "strain"} {
			if cv, ok := curVals[m]; ok {
				if pv, ok2 := priorVals[m]; ok2 {
					d := cv - pv
					delta.Deltas[m] = ptr(d)
					if pv != 0 {
						delta.PctDeltas[m] = ptr(d / math.Abs(pv) * 100)
					}
				}
			}
		}
		assignPeriodFields(&delta)
		delta.Note = periodNote(delta)
		out.YearOverYear = &delta
		out.YoY = &delta
	}
	out.Note = "Positive deltas mean the current period is higher than the comparison period; compare with your personal noise (SWC)."
	return out
}

func lastDayOfMonth(month string) string {
	t, err := time.Parse("2006-01", month)
	if err != nil {
		return month + "-28"
	}
	return t.AddDate(0, 1, -1).Format("2006-01-02")
}

func periodDelta(cal map[string]model.DayPoint, latest string, window int, label string) PeriodWindowDelta {
	curFrom := dateAdd(latest, -(window - 1))
	priorTo := dateAdd(curFrom, -1)
	priorFrom := dateAdd(priorTo, -(window - 1))
	out := PeriodWindowDelta{
		Label: label, CurrentFrom: curFrom, CurrentTo: latest,
		PriorFrom: priorFrom, PriorTo: priorTo,
		Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{},
	}
	for _, m := range []string{"readiness", "rmssd", "rhr", "tst_min", "strain"} {
		cv := calendarValues(cal, curFrom, latest, m, nil)
		pv := calendarValues(cal, priorFrom, priorTo, m, nil)
		if m == "readiness" {
			out.CurrentDays = len(cv)
		}
		if m == "strain" {
			out.PriorDays = len(pv)
		}
		if len(cv) > 0 && len(pv) > 0 {
			cm, _ := mean(cv)
			pm, _ := mean(pv)
			d := cm - pm
			out.Deltas[m] = ptr(d)
			if pm != 0 {
				out.PctDeltas[m] = ptr(d / math.Abs(pm) * 100)
			}
		}
	}
	assignPeriodFields(&out)
	out.Note = periodNote(out)
	return out
}

func assignPeriodFields(p *PeriodWindowDelta) {
	p.Readiness = p.Deltas["readiness"]
	p.RMSSD = p.Deltas["rmssd"]
	p.RHR = p.Deltas["rhr"]
	p.TstMin = p.Deltas["tst_min"]
	p.Strain = p.Deltas["strain"]
}

func periodNote(p PeriodWindowDelta) string {
	var parts []string
	if p.Readiness != nil {
		parts = append(parts, fmt.Sprintf("readiness %s %.1f points", dirWord(*p.Readiness), math.Abs(*p.Readiness)))
	}
	if p.RMSSD != nil {
		parts = append(parts, fmt.Sprintf("RMSSD %s %.1f ms", dirWord(*p.RMSSD), math.Abs(*p.RMSSD)))
	}
	if p.RHR != nil {
		parts = append(parts, fmt.Sprintf("resting HR %s %.1f bpm", dirWord(*p.RHR), math.Abs(*p.RHR)))
	}
	if p.TstMin != nil {
		parts = append(parts, fmt.Sprintf("sleep %s %s", dirWord(*p.TstMin), fmtHoursMin(math.Abs(*p.TstMin))))
	}
	if p.Strain != nil {
		parts = append(parts, fmt.Sprintf("strain %s %.2f", dirWord(*p.Strain), math.Abs(*p.Strain)))
	}
	if len(parts) == 0 {
		return "Not enough paired data in both periods to compare."
	}
	return "Compared with the prior period: " + strings.Join(parts, ", ") + "."
}

func dirWord(d float64) string {
	if d > 0 {
		return "up"
	}
	if d < 0 {
		return "down"
	}
	return "unchanged by"
}

func monthMetricMeans(cal map[string]model.DayPoint, month string) map[string]float64 {
	out := map[string]float64{}
	for _, m := range []string{"readiness", "rmssd", "rhr", "tst_min", "strain"} {
		vals := calendarValues(cal, month+"-01", lastDayOfMonth(month), m, nil)
		if meanV, ok := mean(vals); ok {
			out[m] = meanV
		}
	}
	return out
}

func computeSlopes(view []model.DayPoint) []SlopeResult {
	metrics := []string{"rmssd", "rhr", "tst_min", "strain", "readiness"}
	out := make([]SlopeResult, 0, len(metrics))
	for _, m := range metrics {
		var pts []xyPoint
		var vals []float64
		firstDate := ""
		for _, d := range view {
			v := metricValue(d, m)
			if v == nil {
				continue
			}
			if firstDate == "" {
				firstDate = d.Date
			}
			t, ok := parseDate(d.Date)
			if !ok {
				continue
			}
			ft, ok := parseDate(firstDate)
			if !ok {
				continue
			}
			pts = append(pts, xyPoint{t: t.Sub(ft).Hours() / 24.0, y: *v})
			vals = append(vals, *v)
		}
		sr := SlopeResult{Metric: m, N: len(pts)}
		if len(pts) < 45 {
			sr.Interpretation = fmt.Sprintf("Needs at least 45 valid days for a trend (have %d).", len(pts))
			out = append(out, sr)
			continue
		}
		if slopePerDay, ok := theilSenSlope(pts); ok {
			slopePerMonth := slopePerDay * 30.4375
			sr.SlopePerMonth = ptr(slopePerMonth)
			if lo, hi, okCI := movingBlockBootstrapSlope(pts, 7, 100); okCI {
				sr.CILow = ptr(lo * 30.4375)
				sr.CIHigh = ptr(hi * 30.4375)
			}
			if s, okSD := sd(vals); okSD {
				sr.SWCPerMonth = ptr(0.5 * s)
			}
			if sr.CILow != nil && sr.CIHigh != nil {
				if *sr.CILow > 0 || *sr.CIHigh < 0 {
					if sr.SWCPerMonth != nil && math.Abs(slopePerMonth) >= *sr.SWCPerMonth {
						sr.Meaningful = true
					}
				}
			}
			if slopePerMonth > 0 {
				sr.Interpretation = fmt.Sprintf("Rising by about %.2f per month", slopePerMonth)
			} else if slopePerMonth < 0 {
				sr.Interpretation = fmt.Sprintf("Falling by about %.2f per month", -slopePerMonth)
			} else {
				sr.Interpretation = "Flat trend"
			}
			if sr.CILow != nil && sr.CIHigh != nil {
				sr.Interpretation += fmt.Sprintf(" (95%% CI %.2f to %.2f)", *sr.CILow, *sr.CIHigh)
			}
			if sr.Meaningful {
				sr.Interpretation += " — larger than personal day-to-day noise."
			} else {
				sr.Interpretation += " — not clearly larger than normal day-to-day variation."
			}
		} else {
			sr.Interpretation = "Trend could not be estimated."
		}
		out = append(out, sr)
	}
	return out
}

// ComputeSlopes is the exported helper used by the /trends endpoint.
func ComputeSlopes(view []model.DayPoint) []SlopeResult {
	out := computeSlopes(view)
	if out == nil {
		return []SlopeResult{}
	}
	return out
}

// ComputePeriodComparison is the exported helper used by /cohorts.
func ComputePeriodComparison(days, view []model.DayPoint, tzOffsetMin int) PeriodComparison {
	return computePeriodComparison(days, view, tzOffsetMin)
}

func computeSeasonality(days, view []model.DayPoint) Seasonality {
	totalDays := len(view)
	if totalDays < 365 {
		return Seasonality{
			Available: false, DaysNeeded: 365 - totalDays,
			Note: "Calibrating — needs 12+ months for seasonal decomposition",
		}
	}
	metrics := []string{"rmssd", "readiness", "tst_min", "rhr"}
	bestMetric := ""
	var bestVals []float64
	var bestTimes []float64
	for _, m := range metrics {
		var vals, ts []float64
		var first time.Time
		for _, d := range view {
			v := metricValue(d, m)
			if v == nil {
				continue
			}
			t, ok := parseDate(d.Date)
			if !ok {
				continue
			}
			if first.IsZero() {
				first = t
			}
			vals = append(vals, *v)
			ts = append(ts, t.Sub(first).Hours()/24.0)
		}
		if len(vals) > len(bestVals) {
			bestMetric, bestVals, bestTimes = m, vals, ts
		}
	}
	if len(bestVals) < 180 {
		return Seasonality{
			Available: false, DaysNeeded: 0,
			Note: "Enough calendar span, but not enough daily values for seasonal decomposition",
		}
	}
	amp, phase, peak, r2, ok := harmonicFit(bestTimes, bestVals)
	if !ok {
		return Seasonality{Available: false, DaysNeeded: 0, Note: "Seasonal fit failed."}
	}
	return Seasonality{
		Available: true, DaysNeeded: 0, Metric: bestMetric,
		Amplitude: ptr(amp), Phase: ptr(phase), PeakDayOfYear: ptr(peak), R2: ptr(r2),
		Note: fmt.Sprintf("Annual harmonic fit for %s explains %.0f%% of variance; peak around day %.0f of the year.", bestMetric, r2*100, peak),
	}
}

// harmonicFit fits y = a + b*sin(2πt/365.25) + c*cos(2πt/365.25).
func harmonicFit(ts, ys []float64) (amplitude, phase, peakDay, r2 float64, ok bool) {
	n := float64(len(ts))
	if len(ts) < 3 {
		return 0, 0, 0, 0, false
	}
	var sumS, sumC, sumSS, sumCC, sumSC float64
	var sumY, sumSY, sumCY float64
	const period = 365.25
	for i := range ts {
		ang := 2 * math.Pi * ts[i] / period
		s, c := math.Sin(ang), math.Cos(ang)
		sumS += s
		sumC += c
		sumSS += s * s
		sumCC += c * c
		sumSC += s * c
		sumY += ys[i]
		sumSY += s * ys[i]
		sumCY += c * ys[i]
	}
	// Solve normal equations for [n, sumS, sumC; ...] * [a,b,c] = [sumY,sumSY,sumCY].
	A := [3][3]float64{{n, sumS, sumC}, {sumS, sumSS, sumSC}, {sumC, sumSC, sumCC}}
	B := [3]float64{sumY, sumSY, sumCY}
	sol, okSolve := solve3(A, B)
	if !okSolve {
		return 0, 0, 0, 0, false
	}
	a, b, c := sol[0], sol[1], sol[2]
	amplitude = math.Hypot(b, c)
	phase = math.Atan2(c, b) // y = amp * sin(ang + phase)
	// Peak where ang + phase = pi/2 -> ang = pi/2 - phase.
	peakRad := math.Pi/2 - phase
	for peakRad < 0 {
		peakRad += 2 * math.Pi
	}
	peakRad = math.Mod(peakRad, 2*math.Pi)
	peakDay = peakRad / (2 * math.Pi) * period
	var meanY float64
	for _, y := range ys {
		meanY += y
	}
	meanY /= n
	var ssTot, ssRes float64
	for i := range ts {
		ang := 2 * math.Pi * ts[i] / period
		pred := a + b*math.Sin(ang) + c*math.Cos(ang)
		ssRes += (ys[i] - pred) * (ys[i] - pred)
		ssTot += (ys[i] - meanY) * (ys[i] - meanY)
	}
	if ssTot > 0 {
		r2 = clamp(1-ssRes/ssTot, 0, 1)
	}
	return amplitude, phase, peakDay, r2, true
}

func solve3(A [3][3]float64, B [3]float64) ([3]float64, bool) {
	var out [3]float64
	// Gaussian elimination with partial pivoting.
	for col := 0; col < 3; col++ {
		pivot := col
		for row := col + 1; row < 3; row++ {
			if math.Abs(A[row][col]) > math.Abs(A[pivot][col]) {
				pivot = row
			}
		}
		if math.Abs(A[pivot][col]) < 1e-12 {
			return out, false
		}
		A[col], A[pivot] = A[pivot], A[col]
		B[col], B[pivot] = B[pivot], B[col]
		for row := col + 1; row < 3; row++ {
			f := A[row][col] / A[col][col]
			for k := col; k < 3; k++ {
				A[row][k] -= f * A[col][k]
			}
			B[row] -= f * B[col]
		}
	}
	for row := 2; row >= 0; row-- {
		s := B[row]
		for k := row + 1; k < 3; k++ {
			s -= A[row][k] * out[k]
		}
		out[row] = s / A[row][row]
	}
	return out, true
}

func computeLongitudinal(days, view []model.DayPoint, sessions []model.Session, tzOffsetMin int) LongitudinalSummary {
	regimes := computeRegimeSummaries(view)
	if regimes == nil {
		regimes = []RegimeSummary{}
	}
	monthly := computeMonthlyCohorts(days, view, sessions, tzOffsetMin)
	if monthly == nil {
		monthly = []MonthlyCohort{}
	}
	slopes := computeSlopes(view)
	return LongitudinalSummary{
		Regimes: regimes, MonthlyCohorts: monthly,
		PeriodComparison: computePeriodComparison(days, view, tzOffsetMin),
		Slopes:           slopes, Seasonality: computeSeasonality(days, view),
	}
}

// BuildCohorts returns weekly or monthly cohort rows for /api/v1/cohorts.
func BuildCohorts(days, view []model.DayPoint, sessions []model.Session, tzOffsetMin int, granularity string) []CohortRow {
	if granularity == "week" {
		ws := computeWeeklyCohorts(days, view, sessions, tzOffsetMin)
		out := make([]CohortRow, 0, len(ws))
		for _, w := range ws {
			out = append(out, CohortRow{
				Period: w.Week, Week: w.Week, StartDate: w.StartDate, EndDate: w.EndDate,
				Days: w.Days, CoveragePct: w.CoveragePct, Readiness: w.Readiness, RMSSD: w.RMSSD,
				RHR: w.RHR, TstMin: w.TstMin, Strain: w.Strain, SRI: w.SRI,
				Sessions: w.Sessions, SessionMin: w.SessionMin,
			})
		}
		return out
	}
	ms := computeMonthlyCohorts(days, view, sessions, tzOffsetMin)
	out := make([]CohortRow, 0, len(ms))
	for _, m := range ms {
		out = append(out, CohortRow{
			Period: m.Month, Month: m.Month, StartDate: m.Month + "-01",
			EndDate: lastDayOfMonth(m.Month), Days: m.Days, CoveragePct: m.CoveragePct,
			Readiness: m.Readiness, RMSSD: m.RMSSD, RHR: m.RHR, TstMin: m.TstMin,
			Strain: m.Strain, SRI: m.SRI, Sessions: m.Sessions, SessionMin: m.SessionMin,
		})
	}
	return out
}
