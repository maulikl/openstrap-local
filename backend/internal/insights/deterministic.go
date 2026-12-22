// Package insights computes deterministic, evidence-backed analytics from the
// user's own non-null data. There is no model and no imputation here: every
// number in a card can be traced to a date and a stored value.
package insights

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/model"
)

// InsightCard is one prioritised finding.
type InsightCard struct {
	ID          string `json:"id"`
	Category    string `json:"category"`
	Severity    string `json:"severity"`
	Title       string `json:"title"`
	Metric      string `json:"metric"`
	Detail      string `json:"detail"`
	Evidence    string `json:"evidence"`
	WhatItMeans string `json:"whatItMeans,omitempty"`
	WhatToTry   string `json:"whatToTry,omitempty"`
	Recent      bool   `json:"recent"`
}

// ACWRCurrent is the latest acute:chronic workload ratio.
type ACWRCurrent struct {
	Date       string   `json:"date"`
	Acute7d    *float64 `json:"acute7d"`
	Chronic28d *float64 `json:"chronic28d"`
	Ratio      *float64 `json:"ratio"`
	Zone       string   `json:"zone"`
}

// ACWRPoint is one day of the ACWR series.
type ACWRPoint struct {
	Date       string   `json:"date"`
	Strain     *float64 `json:"strain"`
	Acute7d    *float64 `json:"acute7d"`
	Chronic28d *float64 `json:"chronic28d"`
	Ratio      *float64 `json:"ratio"`
}

// ACWR is the acute:chronic workload response block.
type ACWR struct {
	Current *ACWRCurrent `json:"current"`
	Series  []ACWRPoint  `json:"series"`
}

// AnomalySignal is one deviating metric.
type AnomalySignal struct {
	Metric   string   `json:"metric"`
	Value    *float64 `json:"value"`
	Baseline *float64 `json:"baseline"`
	ZScore   *float64 `json:"zScore"`
}

// Anomaly is one multi-signal anomaly day.
type Anomaly struct {
	Date          string          `json:"date"`
	Severity      string          `json:"severity"`
	Score         *float64        `json:"score"`
	Source        string          `json:"source"`
	Signals       []AnomalySignal `json:"signals"`
	Summary       string          `json:"summary"`
	PersistedDays int             `json:"persistedDays"`
	Sustained     bool            `json:"sustained"`
	Recent        bool            `json:"recent"`
	DaysAgo       int             `json:"daysAgo"`
}

// Correlation is one calendar-aligned lagged correlation.
type Correlation struct {
	XMetric        string   `json:"xMetric"`
	YMetric        string   `json:"yMetric"`
	LagDays        int      `json:"lagDays"`
	R              *float64 `json:"r"`
	N              int      `json:"n"`
	Strength       string   `json:"strength"`
	Direction      string   `json:"direction"`
	Interpretation string   `json:"interpretation"`
	SpearmanR      *float64 `json:"spearmanR"`
	NEff           *float64 `json:"nEff"`
	PValue         *float64 `json:"pValue"`
	QValue         *float64 `json:"qValue"`
	Significant    bool     `json:"significant"`
	PlainMeaning   string   `json:"plainMeaning"`
}

// WeekdayPattern is the Sun–Sat rhythm summary.
type WeekdayPattern struct {
	Weekday      int      `json:"weekday"`
	Label        string   `json:"label"`
	Count        int      `json:"count"`
	AvgReadiness *float64 `json:"avgReadiness"`
	AvgHrv       *float64 `json:"avgHrv"`
	AvgRhr       *float64 `json:"avgRhr"`
	AvgStrain    *float64 `json:"avgStrain"`
	AvgSleepMin  *float64 `json:"avgSleepMin"`
}

// WorkoutImpact is recovery the day after a workout type.
type WorkoutImpact struct {
	Type                  string   `json:"type"`
	Count                 int      `json:"count"`
	AvgStrain             *float64 `json:"avgStrain"`
	NextDayReadinessDelta *float64 `json:"nextDayReadinessDelta"`
	NextDayHrvPctDelta    *float64 `json:"nextDayHrvPctDelta"`
	NextDayRhrDelta       *float64 `json:"nextDayRhrDelta"`
}

// DeterministicResult is GET /insights/deterministic.
type DeterministicResult struct {
	GeneratedAt          string                     `json:"generatedAt"`
	WindowDays           int                        `json:"windowDays"`
	DataQualityNote      string                     `json:"dataQualityNote"`
	Cards                []InsightCard              `json:"cards"`
	ACWR                 ACWR                       `json:"acwr"`
	Anomalies            []Anomaly                  `json:"anomalies"`
	Correlations         []Correlation              `json:"correlations"`
	WeekdayPatterns      []WeekdayPattern           `json:"weekdayPatterns"`
	WorkoutImpacts       []WorkoutImpact            `json:"workoutImpacts"`
	SleepArchitecture    SleepArchitecture          `json:"sleepArchitecture"`
	Autonomic            AutonomicSummary           `json:"autonomic"`
	LoadAnalysis         LoadAnalysis               `json:"loadAnalysis"`
	AllostaticLoad       AllostaticLoad             `json:"allostaticLoad"`
	Longitudinal         LongitudinalSummary        `json:"longitudinal"`
	RawTelemetryInsights analytics.TelemetrySummary `json:"rawTelemetryInsights"`

	// Internal context used by dossier and offline report builders.
	sessions    []model.Session
	annotations []model.Annotation
	tzOffsetMin int
}

// Input is everything the deterministic engine needs.
type Input struct {
	Days        []model.DayPoint
	Sessions    []model.Session
	Annotations []model.Annotation
	Telemetry   *analytics.TelemetrySummary
	BandEvents  int64
	TZOffsetMin int
	WindowDays  int
	Now         time.Time
}

// Compute runs every deterministic analysis.
func Compute(in Input) *DeterministicResult {
	now := in.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	days := in.Days
	start := 0
	window := in.WindowDays
	if window > 0 && window < len(days) {
		start = len(days) - window
	}
	view := days[start:]
	res := &DeterministicResult{
		GeneratedAt:       now.UTC().Format(time.RFC3339),
		WindowDays:        window,
		Cards:             make([]InsightCard, 0),
		ACWR:              ACWR{Series: make([]ACWRPoint, 0)},
		Anomalies:         make([]Anomaly, 0),
		Correlations:      make([]Correlation, 0),
		WeekdayPatterns:   make([]WeekdayPattern, 0),
		WorkoutImpacts:    make([]WorkoutImpact, 0),
		SleepArchitecture: SleepArchitecture{Trend: make([]SleepTrendPoint, 0)},
		Longitudinal: LongitudinalSummary{
			Regimes: make([]RegimeSummary, 0), MonthlyCohorts: make([]MonthlyCohort, 0),
			Slopes: make([]SlopeResult, 0),
			PeriodComparison: PeriodComparison{
				Last30dVsPrior30d: PeriodWindowDelta{Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{}},
				Last90dVsPrior90d: PeriodWindowDelta{Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{}},
			},
		},
		LoadAnalysis: LoadAnalysis{WeeklySeries: make([]WeeklyLoadPoint, 0)},
		sessions:     in.Sessions, annotations: in.Annotations, tzOffsetMin: in.TZOffsetMin,
	}
	if in.Telemetry != nil {
		res.RawTelemetryInsights = *in.Telemetry
	}
	res.RawTelemetryInsights.BandEventsCount = in.BandEvents

	byDate := make(map[string]model.DayPoint, len(days))
	times := make([]time.Time, len(days))
	for i, d := range days {
		byDate[d.Date] = d
		if t, err := time.Parse("2006-01-02", d.Date); err == nil {
			times[i] = t
		}
	}
	viewSet := make(map[string]struct{}, len(view))
	for _, d := range view {
		viewSet[d.Date] = struct{}{}
	}
	res.ACWR = computeACWR(days, view, times, viewSet)
	res.Anomalies = computeAnomalies(days, view)
	res.Correlations = computeCorrelations(days, view)
	res.WeekdayPatterns = computeWeekdays(view, times[start:])
	res.WorkoutImpacts = computeWorkoutImpacts(days, in.Sessions, view, in.TZOffsetMin, times)
	res.SleepArchitecture = computeSleep(days, view)
	res.Autonomic = computeAutonomic(days, view)
	res.LoadAnalysis = computeLoadAnalysis(days, view, in.Sessions, in.TZOffsetMin)
	res.AllostaticLoad = computeAllostatic(days, view)
	res.Longitudinal = computeLongitudinal(days, view, in.Sessions, in.TZOffsetMin)
	res.DataQualityNote = qualityNote(days, view)
	res.Cards = buildCards(res, days, view, byDate, times)
	return res
}

// --- ACWR ---

func computeACWR(days, view []model.DayPoint, times []time.Time, viewSet map[string]struct{}) ACWR {
	out := ACWR{Series: make([]ACWRPoint, 0)}
	for i := range days {
		d := days[i]
		strain := d.Get("strain")
		if strain == nil {
			continue
		}
		acute := trailingMean(days, times, i, 7, "strain", true)
		chronic := trailingMean(days, times, i, 28, "strain", true)
		pt := ACWRPoint{Date: d.Date, Strain: strain, Acute7d: acute, Chronic28d: chronic}
		if acute != nil && chronic != nil && *chronic != 0 {
			r := *acute / *chronic
			pt.Ratio = &r
		}
		if _, ok := viewSet[d.Date]; ok {
			out.Series = append(out.Series, pt)
		}
		if pt.Ratio != nil {
			out.Current = &ACWRCurrent{
				Date: pt.Date, Acute7d: pt.Acute7d, Chronic28d: pt.Chronic28d,
				Ratio: pt.Ratio, Zone: acwrZone(*pt.Ratio),
			}
		}
	}
	return out
}

func acwrZone(r float64) string {
	switch {
	case r < 0.8:
		return "undertraining"
	case r <= 1.3:
		return "optimal"
	case r <= 1.5:
		return "building"
	default:
		return "overreaching"
	}
}

// --- anomalies ---

func computeAnomalies(days, view []model.DayPoint) []Anomaly {
	cal := buildCalendar(days)
	viewSet := make(map[string]struct{}, len(view))
	for _, d := range view {
		viewSet[d.Date] = struct{}{}
	}
	latestDate := ""
	for _, d := range days {
		if d.Date > latestDate {
			latestDate = d.Date
		}
	}
	for _, d := range view {
		if d.Date > latestDate {
			latestDate = d.Date
		}
	}
	out := make([]Anomaly, 0)
	for _, d := range view {
		if !usableDay(d) {
			continue
		}
		var signals []AnomalySignal
		score := 0.0
		seenHRV := false
		for _, spec := range robustSignalSpecs {
			z, val, base, ok := robustHostileZ(cal, d, spec)
			if !ok || z <= 1.5 {
				continue
			}
			signed, _, _, okSigned := robustSignedZ(cal, d, spec)
			if !okSigned {
				signed = z
			}
			signals = append(signals, AnomalySignal{
				Metric: spec.Metric, Value: ptr(val), Baseline: ptr(base), ZScore: ptr(signed),
			})
			score += math.Abs(z)
			if spec.Metric == "ln_rmssd" {
				seenHRV = true
			}
		}
		// Backward-compatible RMSSD alias alongside the log-scale HRV signal.
		if seenHRV {
			rmssdSpec := robustSignalSpec{Metric: "rmssd", Direction: -1, Floor: 0.5}
			if z, val, base, ok := robustHostileZ(cal, d, rmssdSpec); ok && z > 1.5 {
				signals = append(signals, AnomalySignal{
					Metric: "rmssd", Value: ptr(val), Baseline: ptr(base), ZScore: ptr(-z),
				})
			}
		}
		// Legacy readiness signal retained additively.
		readSpec := robustSignalSpec{Metric: "readiness", Direction: -1, Floor: 0.5}
		if z, val, base, ok := robustHostileZ(cal, d, readSpec); ok && z > 1.5 {
			signals = append(signals, AnomalySignal{
				Metric: "readiness", Value: ptr(val), Baseline: ptr(base), ZScore: ptr(-z),
			})
			score += math.Abs(z)
		}
		if len(signals) < 2 {
			continue
		}
		persisted, sustained := persistenceFor(cal, d.Date)
		severity := "watch"
		if score >= 3.5 || hasReadinessAlert(signals) || sustained {
			severity = "alert"
		}
		daysAgo := 0
		if latestDate != "" {
			if n := daysBetween(d.Date, latestDate); n > 0 {
				daysAgo = n
			}
		}
		recent := daysAgo <= 3
		if !recent {
			severity = "info"
		}
		var parts []string
		seenPart := map[string]bool{}
		for _, s := range signals {
			if s.Metric == "rmssd" {
				continue
			}
			key := strings.ToUpper(s.Metric)
			if seenPart[key] {
				continue
			}
			seenPart[key] = true
			if s.ZScore != nil {
				parts = append(parts, fmt.Sprintf("%s %+.1fz", key, *s.ZScore))
			}
		}
		out = append(out, Anomaly{
			Date: d.Date, Severity: severity, Score: ptr(score), Source: d.Source,
			Signals: signals, Summary: strings.Join(parts, ", "),
			PersistedDays: persisted, Sustained: sustained,
			Recent: recent, DaysAgo: daysAgo,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	if len(out) > 30 {
		out = out[:30]
	}
	return out
}

func persistenceFor(cal map[string]model.DayPoint, date string) (persistedDays int, sustained bool) {
	dayStressed := func(d model.DayPoint) bool {
		med, n, ok := dayMedianHostileZ(cal, d)
		if !ok || n == 0 {
			return false
		}
		if med >= 1.5 {
			return true
		}
		elevated := 0
		for _, spec := range robustSignalSpecs {
			if z, _, _, okZ := robustHostileZ(cal, d, spec); okZ && z >= 1.5 {
				elevated++
			}
		}
		return elevated >= 2
	}
	// Consecutive days ending at date with a hostile median or >=2 elevated signals.
	for back := 0; back < 14; back++ {
		d, ok := cal[dateAdd(date, -back)]
		if !ok || !usableDay(d) {
			break
		}
		med, n, okMed := dayMedianHostileZ(cal, d)
		if !okMed || n == 0 || (med < 1.0 && !dayStressed(d)) {
			break
		}
		persistedDays++
	}
	stressed := 0
	for back := 0; back < 3; back++ {
		d, ok := cal[dateAdd(date, -back)]
		if !ok || !usableDay(d) {
			continue
		}
		if dayStressed(d) {
			stressed++
		}
	}
	sustained = stressed >= 2
	return persistedDays, sustained
}

func dayMedianHostileZ(cal map[string]model.DayPoint, d model.DayPoint) (float64, int, bool) {
	var zs []float64
	for _, spec := range robustSignalSpecs {
		if z, _, _, ok := robustHostileZ(cal, d, spec); ok {
			zs = append(zs, z)
		}
	}
	if len(zs) == 0 {
		return 0, 0, false
	}
	med, ok := median(zs)
	return med, len(zs), ok
}

func hasReadinessAlert(signals []AnomalySignal) bool {
	for _, s := range signals {
		if s.Metric == "readiness" && s.ZScore != nil && *s.ZScore < -2 {
			return true
		}
	}
	return false
}

// --- correlations ---

type pair struct {
	x, y string
	lag  int
}

func computeCorrelations(days, view []model.DayPoint) []Correlation {
	cal := buildCalendar(days)
	pairs := []pair{
		{"strain", "rmssd", 1},
		{"strain", "readiness", 1},
		{"tst_min", "readiness", 0},
		{"deep_min", "rmssd", 0},
		{"efficiency", "readiness", 0},
		{"rhr", "rmssd", 0},
	}
	type pending struct {
		idx int
		p   float64
	}
	out := make([]Correlation, 0, len(pairs))
	var pendingP []pending
	for _, p := range pairs {
		var xs, ys []float64
		for _, d := range view {
			x := metricValue(d, p.x)
			if x == nil {
				continue
			}
			targetDate := dateAdd(d.Date, p.lag)
			td, ok := cal[targetDate]
			if !ok {
				continue
			}
			y := metricValue(td, p.y)
			if y == nil {
				continue
			}
			xs = append(xs, *x)
			ys = append(ys, *y)
		}
		if len(xs) < 8 {
			continue
		}
		r, ok := pearson(xs, ys)
		if !ok {
			continue
		}
		strength, direction := describeR(r)
		rho := r
		if s, okS := spearman(xs, ys); okS {
			rho = s
		}
		nEff := effectiveSampleSize(xs, ys)
		pval := twoSidedPFromR(r, nEff)
		lagTxt := "same day"
		if p.lag == 1 {
			lagTxt = "next day"
		} else if p.lag > 1 {
			lagTxt = fmt.Sprintf("%d days later", p.lag)
		} else if p.lag < 0 {
			lagTxt = fmt.Sprintf("%d days earlier", -p.lag)
		}
		c := Correlation{
			XMetric: p.x, YMetric: p.y, LagDays: p.lag, R: ptr(r), N: len(xs),
			Strength: strength, Direction: direction,
			Interpretation: fmt.Sprintf("%s %s is %sly associated with %s %s (r=%.2f, n=%d).",
				p.x, "today", direction, p.y, lagTxt, r, len(xs)),
			SpearmanR: ptr(rho), NEff: ptr(nEff), PValue: ptr(pval),
		}
		pendingP = append(pendingP, pending{idx: len(out), p: pval})
		out = append(out, c)
	}
	if len(pendingP) > 0 {
		pvals := make([]float64, len(pendingP))
		for i, pp := range pendingP {
			pvals[i] = pp.p
		}
		qvals := bhAdjust(pvals)
		for i, pp := range pendingP {
			q := qvals[i]
			c := &out[pp.idx]
			c.QValue = ptr(q)
			c.Significant = q <= 0.10 && c.N >= 30
			c.PlainMeaning = correlationPlainMeaning(*c)
		}
	}
	return out
}

func correlationPlainMeaning(c Correlation) string {
	lagTxt := "the same day"
	if c.LagDays == 1 {
		lagTxt = "the next day"
	} else if c.LagDays > 1 {
		lagTxt = fmt.Sprintf("%d days later", c.LagDays)
	}
	verb := "tends to be higher"
	if c.Direction == "negative" {
		verb = "tends to be lower"
	}
	base := fmt.Sprintf("When %s is higher, %s %s %s", metricLabel(c.XMetric), metricLabel(c.YMetric), lagTxt, verb)
	if c.R != nil {
		base += fmt.Sprintf(" (r=%.2f, n=%d)", *c.R, c.N)
	}
	if c.Significant {
		base += ". This pattern survives multiple-comparison correction, though it is still a correlation rather than proof of cause."
	} else {
		base += ". This pattern is not strong enough to rule out normal day-to-day noise."
	}
	return base
}

func describeR(r float64) (strength, direction string) {
	a := math.Abs(r)
	switch {
	case a < 0.2:
		strength = "negligible"
	case a < 0.4:
		strength = "weak"
	case a < 0.6:
		strength = "moderate"
	case a < 0.8:
		strength = "strong"
	default:
		strength = "very strong"
	}
	if r < 0 {
		direction = "negative"
	} else {
		direction = "positive"
	}
	return
}

// --- weekday rhythm ---

var weekdayLabels = []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}

func computeWeekdays(view []model.DayPoint, times []time.Time) []WeekdayPattern {
	if len(view) == 0 {
		return make([]WeekdayPattern, 0)
	}
	type acc struct {
		count int
		vals  map[string][]float64
	}
	accs := make([]acc, 7)
	for i := range accs {
		accs[i].vals = map[string][]float64{}
	}
	for i, d := range view {
		if i >= len(times) || times[i].IsZero() {
			continue
		}
		w := int(times[i].Weekday())
		accs[w].count++
		for _, k := range []string{"readiness", "rmssd", "rhr", "strain", "tst_min"} {
			if v := metricValue(d, k); v != nil {
				accs[w].vals[k] = append(accs[w].vals[k], *v)
			}
		}
	}
	out := make([]WeekdayPattern, 7)
	for i := range out {
		out[i] = WeekdayPattern{
			Weekday: i, Label: weekdayLabels[i], Count: accs[i].count,
			AvgReadiness: meanPtr(accs[i].vals["readiness"]),
			AvgHrv:       meanPtr(accs[i].vals["rmssd"]),
			AvgRhr:       meanPtr(accs[i].vals["rhr"]),
			AvgStrain:    meanPtr(accs[i].vals["strain"]),
			AvgSleepMin:  meanPtr(accs[i].vals["tst_min"]),
		}
	}
	return out
}

// --- workouts ---

func computeWorkoutImpacts(days []model.DayPoint, sessions []model.Session, view []model.DayPoint, tzOffset int, times []time.Time) []WorkoutImpact {
	window := map[string]bool{}
	for _, d := range view {
		window[d.Date] = true
	}
	index := map[string]int{}
	for i, d := range days {
		index[d.Date] = i
	}
	type acc struct {
		n              int
		strain         []float64
		readinessDelta []float64
		hrvPctDelta    []float64
		rhrDelta       []float64
	}
	accs := map[string]*acc{}
	for _, s := range sessions {
		sessionTime := time.Unix(s.StartTs+int64(tzOffset)*60, 0).UTC()
		day := sessionTime.Format("2006-01-02")
		if !window[day] {
			continue
		}
		a := accs[s.Type]
		if a == nil {
			a = &acc{}
			accs[s.Type] = a
		}
		a.n++
		if s.Strain != nil {
			a.strain = append(a.strain, *s.Strain)
		}
		next := sessionTime.AddDate(0, 0, 1).Format("2006-01-02")
		idx, ok := index[next]
		if !ok {
			continue
		}
		nd := days[idx]
		if base, _, n := priorStats(days, times, idx, 28, "readiness"); n >= 7 {
			if v := metricValue(nd, "readiness"); v != nil {
				a.readinessDelta = append(a.readinessDelta, *v-*base)
			}
		}
		if base, _, n := priorStats(days, times, idx, 28, "rmssd"); n >= 7 && *base != 0 {
			if v := metricValue(nd, "rmssd"); v != nil {
				a.hrvPctDelta = append(a.hrvPctDelta, (*v-*base) / *base * 100)
			}
		}
		if base, _, n := priorStats(days, times, idx, 28, "rhr"); n >= 7 {
			if v := metricValue(nd, "rhr"); v != nil {
				a.rhrDelta = append(a.rhrDelta, *v-*base)
			}
		}
	}
	out := make([]WorkoutImpact, 0)
	for typ, a := range accs {
		if a.n < 3 {
			continue
		}
		out = append(out, WorkoutImpact{
			Type: typ, Count: a.n, AvgStrain: meanPtr(a.strain),
			NextDayReadinessDelta: meanPtr(a.readinessDelta),
			NextDayHrvPctDelta:    meanPtr(a.hrvPctDelta),
			NextDayRhrDelta:       meanPtr(a.rhrDelta),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Type < out[j].Type
	})
	return out
}

// --- cards ---

func buildCards(res *DeterministicResult, days, view []model.DayPoint, byDate map[string]model.DayPoint, times []time.Time) []InsightCard {
	cards := make([]InsightCard, 0)
	if c := res.ACWR.Current; c != nil && c.Ratio != nil {
		sev := "info"
		switch c.Zone {
		case "optimal":
			sev = "positive"
		case "building":
			sev = "info"
		case "overreaching":
			sev = "warning"
		case "undertraining":
			sev = "info"
		}
		cards = append(cards, InsightCard{
			ID: "acwr-current", Category: "load", Severity: sev,
			Title:  fmt.Sprintf("Training load ratio %.2f (%s)", *c.Ratio, c.Zone),
			Metric: "strain", Detail: fmt.Sprintf("Acute 7-day strain is %.1f against a chronic 28-day baseline of %.1f (%s).", *c.Acute7d, *c.Chronic28d, c.Zone),
			Evidence:    fmt.Sprintf("%s: acute7d=%.2f, chronic28d=%.2f, ratio=%.2f", c.Date, *c.Acute7d, *c.Chronic28d, *c.Ratio),
			WhatItMeans: fmt.Sprintf("Your recent 7-day training load is %.0f%% of your 28-day baseline, which lands in the %s range.", *c.Ratio*100, c.Zone),
			WhatToTry:   cardLoadTip(c.Zone),
		})
	}
	if len(res.Anomalies) > 0 {
		a := res.Anomalies[0]
		evidence := fmt.Sprintf("%s (%s), combined score %.1f, %s", a.Date, a.Source, ptrVal(a.Score), relativeDayPhrase(a.DaysAgo))
		if a.Recent {
			sev := "warning"
			switch a.Severity {
			case "alert":
				sev = "alert"
			case "warning":
				sev = "warning"
			}
			cards = append(cards, InsightCard{
				ID: "anomaly-latest", Category: "anomaly", Severity: sev,
				Title:  fmt.Sprintf("Recovery signals diverged on %s", a.Date),
				Metric: "readiness", Detail: a.Summary,
				Evidence:    evidence,
				WhatItMeans: "Several recovery measurements moved away from your personal baseline on the same day. This is a signal to pay attention to recovery, not a medical diagnosis.",
				WhatToTry:   "Take it easier over the next 2–3 days, prioritize sleep and fluids, and watch whether the signals return toward baseline.",
				Recent:      true,
			})
		} else {
			cards = append(cards, InsightCard{
				ID: "anomaly-latest", Category: "anomaly", Severity: "info",
				Title:  fmt.Sprintf("Past recovery dip on %s (%d days ago)", a.Date, a.DaysAgo),
				Metric: "readiness", Detail: a.Summary,
				Evidence:    evidence,
				WhatItMeans: "Recovery metrics moved away from baseline on that day; useful as historical context when reviewing training or illness.",
				WhatToTry:   "Tag what happened around that date in Experiments & Notes so future reviews remember the context.",
				Recent:      false,
			})
		}
	}
	// Strongest correlation.
	var best *Correlation
	for i := range res.Correlations {
		c := &res.Correlations[i]
		if c.R == nil || c.N < 10 {
			continue
		}
		if best == nil || math.Abs(*c.R) > math.Abs(*best.R) {
			best = c
		}
	}
	if best != nil {
		cards = append(cards, InsightCard{
			ID: "correlation-top", Category: "correlation", Severity: "info",
			Title:  fmt.Sprintf("%s and %s move %sly", metricLabel(best.XMetric), metricLabel(best.YMetric), best.Direction),
			Metric: best.XMetric, Detail: best.Interpretation,
			Evidence:    fmt.Sprintf("Pearson r=%.2f, n=%d, lag=%d day(s)", *best.R, best.N, best.LagDays),
			WhatItMeans: best.PlainMeaning,
			WhatToTry:   "Use this as a personal pattern to test, not a rule: change one habit at a time and see whether the relationship holds over several weeks.",
		})
	}
	if res.SleepArchitecture.SleepDebt7dMin != nil {
		debt := *res.SleepArchitecture.SleepDebt7dMin
		sev := "positive"
		if debt >= 120 {
			sev = "warning"
		} else if debt >= 60 {
			sev = "info"
		}
		need := defaultSleepNeedMin
		if res.SleepArchitecture.SleepNeedMin != nil {
			need = *res.SleepArchitecture.SleepNeedMin
		}
		source := res.SleepArchitecture.SleepNeedSource
		if source == "" {
			source = "default_8h"
		}
		avgSleep := "n/a"
		if res.SleepArchitecture.AvgTstMin != nil {
			avgSleep = fmtHoursMin(*res.SleepArchitecture.AvgTstMin)
		}
		cards = append(cards, InsightCard{
			ID: "sleep-debt", Category: "sleep", Severity: sev,
			Title:  fmt.Sprintf("%s of sleep debt over 7 days", fmtHoursMin(debt)),
			Metric: "tst_min", Detail: sleepNeedDetail(res.SleepArchitecture),
			Evidence:    fmt.Sprintf("7-day shortfall %s; nightly need %s (%s); average sleep %s", fmtHoursMin(debt), fmtHoursMin(need), source, avgSleep),
			WhatItMeans: fmt.Sprintf("Over the last 7 days you slept %s less than your nightly need in total.", fmtHoursMin(debt)),
			WhatToTry:   "Protect an extra 30–45 min of sleep for the next few nights rather than trying to repay it all at once.",
		})
	}
	if res.SleepArchitecture.ConsistencyScore != nil {
		score := *res.SleepArchitecture.ConsistencyScore
		sev := "positive"
		if score < 60 {
			sev = "warning"
		} else if score < 75 {
			sev = "info"
		}
		cards = append(cards, InsightCard{
			ID: "sleep-consistency", Category: "sleep", Severity: sev,
			Title:  fmt.Sprintf("Sleep duration consistency %.0f/100", score),
			Metric: "tst_min", Detail: "Lower variability in nightly sleep duration is associated with steadier recovery.",
			Evidence:    fmt.Sprintf("28-day duration consistency score %.0f", score),
			WhatItMeans: "A higher score means your nightly sleep duration is more predictable from day to day.",
			WhatToTry:   "Pick a 30-minute target bedtime and wake window and keep it steady across the week.",
		})
	}
	if res.SleepArchitecture.SocialJetlagMin != nil && *res.SleepArchitecture.SocialJetlagMin >= 60 {
		shift := *res.SleepArchitecture.SocialJetlagMin
		cards = append(cards, InsightCard{
			ID: "social-jetlag", Category: "sleep", Severity: "warning",
			Title:       fmt.Sprintf("Body-clock shift of %s on free days", fmtHoursMin(shift)),
			Metric:      "midsleep_sec",
			Detail:      fmt.Sprintf("Free-day midsleep is %s different from work days.", fmtHoursMin(shift)),
			Evidence:    fmt.Sprintf("free nights=%d, work nights=%d", res.SleepArchitecture.SocialJetlagFreeNights, res.SleepArchitecture.SocialJetlagWorkNights),
			WhatItMeans: "Your sleep midpoint moves later on free days, which can feel like jet lag at the start of the work week.",
			WhatToTry:   "Shift your free-day wake time 20–30 min closer to your work-day time and get bright light soon after waking.",
		})
	}
	if card, ok := longitudinalTrendCard(res); ok {
		cards = append(cards, card)
	}
	if res.Autonomic.Pattern != "" && res.Autonomic.Pattern != "calibrating" {
		sev := "positive"
		if res.Autonomic.Pattern != "adapted" {
			sev = "warning"
		}
		cards = append(cards, InsightCard{
			ID: "autonomic-pattern", Category: "recovery", Severity: sev,
			Title: res.Autonomic.Headline, Metric: "ln_rmssd", Detail: res.Autonomic.WhatItMeans,
			Evidence:    fmt.Sprintf("lnRMSSD7d=%s, baseline60d=%s, SWC=%s, pattern=%s", fptr(res.Autonomic.LnRMSSD7d), fptr(res.Autonomic.Baseline60d), fptr(res.Autonomic.SWC), res.Autonomic.Pattern),
			WhatItMeans: res.Autonomic.WhatItMeans, WhatToTry: res.Autonomic.WhatToTry,
		})
	}
	if res.LoadAnalysis.Monotony != nil && res.LoadAnalysis.MonotonyFlagged {
		cards = append(cards, InsightCard{
			ID: "load-monotony", Category: "load", Severity: "warning",
			Title:  fmt.Sprintf("Training sameness is above your personal threshold (%.2f)", *res.LoadAnalysis.Monotony),
			Metric: "strain", Detail: res.LoadAnalysis.WhatItMeans,
			Evidence:    fmt.Sprintf("monotony=%.2f, fosterStrain=%s", *res.LoadAnalysis.Monotony, fptr(res.LoadAnalysis.FosterStrain)),
			WhatItMeans: res.LoadAnalysis.WhatItMeans,
			WhatToTry:   res.LoadAnalysis.WhatToTry,
		})
	}
	// Most negative workout impact.
	var worst *WorkoutImpact
	for i := range res.WorkoutImpacts {
		w := &res.WorkoutImpacts[i]
		if w.NextDayReadinessDelta == nil || w.Count < 3 {
			continue
		}
		if worst == nil || *w.NextDayReadinessDelta < *worst.NextDayReadinessDelta {
			worst = w
		}
	}
	if worst != nil && *worst.NextDayReadinessDelta < -2 {
		sev := "info"
		if *worst.NextDayReadinessDelta <= -5 {
			sev = "warning"
		}
		hrv := "n/a"
		if worst.NextDayHrvPctDelta != nil {
			hrv = fmt.Sprintf("%+.1f%%", *worst.NextDayHrvPctDelta)
		}
		cards = append(cards, InsightCard{
			ID: "workout-impact", Category: "recovery", Severity: sev,
			Title:  fmt.Sprintf("%s lowers next-day readiness by %.1f", strings.ReplaceAll(worst.Type, "_", " "), -*worst.NextDayReadinessDelta),
			Metric: "readiness", Detail: fmt.Sprintf("%d sessions, average strain %s; next-day HRV change %s.", worst.Count, fptr(worst.AvgStrain), hrv),
			Evidence:    fmt.Sprintf("next-day readiness delta %.1f vs pre-session 28-day baseline", *worst.NextDayReadinessDelta),
			WhatItMeans: fmt.Sprintf("Days after %s sessions tend to show lower readiness than your usual baseline.", strings.ReplaceAll(worst.Type, "_", " ")),
			WhatToTry:   "Give yourself a lighter day or extra sleep after this type of session and see whether the next-day dip shrinks.",
		})
	}
	// RHR and HRV vs baseline on the latest day.
	if len(view) > 0 {
		latest := view[len(view)-1]
		idx := len(days) - 1
		if b, sd, n := priorStats(days, times, idx, 28, "rhr"); n >= 7 && sd != nil && *sd > 0 {
			if v := metricValue(latest, "rhr"); v != nil {
				z := (*v - *b) / *sd
				sev := "info"
				if z > 1.5 {
					sev = "warning"
				} else if z < -1.5 {
					sev = "positive"
				}
				cards = append(cards, InsightCard{
					ID: "rhr-latest", Category: "recovery", Severity: sev,
					Title:  fmt.Sprintf("Resting HR %.0f bpm (%+.1f vs baseline)", *v, *v-*b),
					Metric: "rhr", Detail: fmt.Sprintf("Your 28-day resting HR baseline is %.1f bpm.", *b),
					Evidence:    fmt.Sprintf("%s: rhr=%.0f, baseline=%.1f, z=%+.1f", latest.Date, *v, *b, z),
					WhatItMeans: fmt.Sprintf("Your latest resting heart rate is %.1f bpm %s your 28-day baseline.", math.Abs(*v-*b), map[bool]string{true: "above", false: "below"}[*v >= *b]),
					WhatToTry:   "Compare it with how recovered you feel; if it stays elevated with lower HRV, ease training and prioritize sleep.",
				})
			}
		}
		if b, sd, n := priorStats(days, times, idx, 28, "rmssd"); n >= 7 && sd != nil && *sd > 0 {
			if v := metricValue(latest, "rmssd"); v != nil {
				z := (*v - *b) / *sd
				sev := "info"
				if z < -1.5 {
					sev = "warning"
				} else if z > 1.5 {
					sev = "positive"
				}
				cards = append(cards, InsightCard{
					ID: "hrv-latest", Category: "recovery", Severity: sev,
					Title:  fmt.Sprintf("HRV (RMSSD) %.0f ms (%+.1f vs baseline)", *v, *v-*b),
					Metric: "rmssd", Detail: fmt.Sprintf("Your 28-day RMSSD baseline is %.1f ms.", *b),
					Evidence:    fmt.Sprintf("%s: rmssd=%.0f, baseline=%.1f, z=%+.1f", latest.Date, *v, *b, z),
					WhatItMeans: fmt.Sprintf("Your latest HRV is %.1f ms %s your 28-day baseline; single-day HRV naturally bounces around.", math.Abs(*v-*b), map[bool]string{true: "above", false: "below"}[*v >= *b]),
					WhatToTry:   "Judge HRV by the 7-day trend rather than one reading, and keep sleep and training steady for the next few days.",
				})
			}
		}
	}
	// Raw telemetry.
	rt := res.RawTelemetryInsights
	if rt.Available {
		sev := "info"
		if rt.GoodSignalPct != nil && *rt.GoodSignalPct < 90 {
			sev = "warning"
		} else if rt.GoodSignalPct != nil {
			sev = "positive"
		}
		detail := fmt.Sprintf("%.1f hours of 1 Hz telemetry", rt.SpanHours)
		if rt.NocturnalHrNadir != nil {
			detail += fmt.Sprintf("; nocturnal HR nadir %.0f bpm", *rt.NocturnalHrNadir)
		}
		if rt.MeanRmssdMs != nil {
			detail += fmt.Sprintf("; mean RMSSD %.0f ms", *rt.MeanRmssdMs)
		}
		evidence := "raw 1 Hz / RR stream"
		if rt.GoodSignalPct != nil {
			evidence = fmt.Sprintf("good signal %.1f%%, missing HR %s%%", *rt.GoodSignalPct, fptr(rt.MissingHrPct))
		}
		cards = append(cards, InsightCard{
			ID: "raw-signal", Category: "raw", Severity: sev,
			Title: "Raw band telemetry quality", Metric: "signal_quality_logvar",
			Detail: detail, Evidence: evidence,
			WhatItMeans: "This checks how clean the raw heart-rate signal was during recorded sessions.",
			WhatToTry:   "Keep the band snug and charged; if signal quality is low, re-seat the band before relying on raw HRV values.",
		})
	}
	sort.SliceStable(cards, func(i, j int) bool {
		si, sj := severityRank(cards[i].Severity), severityRank(cards[j].Severity)
		if si != sj {
			return si < sj
		}
		return cardPriority(cards[i]) < cardPriority(cards[j])
	})
	return cards
}

func sleepNeedDetail(sa SleepArchitecture) string {
	need := defaultSleepNeedMin
	if sa.SleepNeedMin != nil {
		need = *sa.SleepNeedMin
	}
	switch sa.SleepNeedSource {
	case "sleep_need_min":
		return fmt.Sprintf("Compared with your recorded nightly sleep need of %s.", fmtHoursMin(need))
	case "personal_28d_median":
		return fmt.Sprintf("Compared with your personal 28-day median sleep of %s per night.", fmtHoursMin(need))
	default:
		return fmt.Sprintf("Compared with a default nightly need of %s.", fmtHoursMin(need))
	}
}

func relativeDayPhrase(daysAgo int) string {
	switch daysAgo {
	case 0:
		return "today"
	case 1:
		return "1 day ago"
	default:
		return fmt.Sprintf("%d days ago", daysAgo)
	}
}

// cardPriority orders cards within the same severity: recent/active findings
// first, then ongoing patterns, then single-day readings, then historical dips.
func cardPriority(c InsightCard) int {
	if c.ID == "anomaly-latest" {
		if c.Recent {
			return 0
		}
		return 4
	}
	switch c.ID {
	case "social-jetlag", "longitudinal-trend", "sleep-debt", "sleep-consistency",
		"autonomic-pattern", "load-monotony", "workout-impact", "acwr-current", "correlation-top":
		return 1
	case "rhr-latest", "hrv-latest":
		return 2
	case "raw-signal":
		return 3
	default:
		return 2
	}
}

func longitudinalTrendCard(res *DeterministicResult) (InsightCard, bool) {
	var best *SlopeResult
	bestScore := -1.0
	priority := map[string]int{"rmssd": 0, "tst_min": 1, "readiness": 2, "rhr": 3, "strain": 4}
	for i := range res.Longitudinal.Slopes {
		sl := &res.Longitudinal.Slopes[i]
		if !sl.Meaningful || sl.SlopePerMonth == nil {
			continue
		}
		score := math.Abs(*sl.SlopePerMonth)
		if sl.SWCPerMonth != nil && *sl.SWCPerMonth > 0 {
			score /= *sl.SWCPerMonth
		}
		if best == nil || score > bestScore || (score == bestScore && priority[sl.Metric] < priority[best.Metric]) {
			best = sl
			bestScore = score
		}
	}
	if best == nil {
		return InsightCard{}, false
	}
	name := plainMetricName(best.Metric)
	dir := "rising"
	if *best.SlopePerMonth < 0 {
		dir = "falling"
	}
	sev := "info"
	category := "recovery"
	switch best.Metric {
	case "rmssd", "readiness":
		if *best.SlopePerMonth > 0 {
			sev = "positive"
		}
	case "tst_min":
		category = "sleep"
		if *best.SlopePerMonth > 0 {
			sev = "positive"
		}
	case "rhr":
		if *best.SlopePerMonth > 0 {
			sev = "warning"
		} else {
			sev = "positive"
		}
	case "strain":
		category = "load"
	}
	whatToTry := "Keep tracking for another two weeks to confirm the trend holds before changing your routine."
	switch {
	case best.Metric == "rmssd" && *best.SlopePerMonth < 0:
		whatToTry = "Protect sleep and keep the next week or two lighter, then re-check whether the trend turns."
	case best.Metric == "tst_min" && *best.SlopePerMonth < 0:
		whatToTry = "Protect an extra 30–45 min of sleep for the next few nights and re-check the trend in two weeks."
	case best.Metric == "rhr" && *best.SlopePerMonth > 0:
		whatToTry = "Add a lighter recovery day and prioritize sleep for the next week while watching whether resting heart rate settles."
	}
	return InsightCard{
		ID: "longitudinal-trend", Category: category, Severity: sev,
		Title:  fmt.Sprintf("Your 90-day %s trend is %s", name, dir),
		Metric: best.Metric,
		Detail: fmt.Sprintf("A multi-month trend in %s that is larger than your normal day-to-day noise.", name),
		Evidence: fmt.Sprintf("metric=%s, slopePerMonth=%.3f, ciLow=%s, ciHigh=%s, swcPerMonth=%s, n=%d",
			best.Metric, *best.SlopePerMonth, fptr(best.CILow), fptr(best.CIHigh), fptr(best.SWCPerMonth), best.N),
		WhatItMeans: fmt.Sprintf("Across the last 90 days, your %s followed a steady %s trend beyond normal day-to-day noise.", name, dir),
		WhatToTry:   whatToTry,
	}, true
}

func plainMetricName(metric string) string {
	switch metric {
	case "rmssd":
		return "HRV"
	case "tst_min":
		return "sleep"
	case "rhr":
		return "resting heart rate"
	case "strain":
		return "training load"
	case "readiness":
		return "readiness"
	}
	return metricLabel(metric)
}

func cardLoadTip(zone string) string {
	switch zone {
	case "overreaching":
		return "Keep the next 5–7 days noticeably lighter and prioritize sleep so the 7-day load can settle."
	case "building":
		return "You are building load; keep the increase gradual and avoid stacking hard days."
	case "undertraining":
		return "If you feel recovered, add a modest session or two rather than a big jump."
	default:
		return "Keep progressing gradually and aim to keep weekly load near your recent average."
	}
}

func severityRank(s string) int {
	switch s {
	case "alert":
		return 0
	case "warning":
		return 1
	case "positive":
		return 2
	default:
		return 3
	}
}

// --- helpers ---

func qualityNote(days, view []model.DayPoint) string {
	native, imported := 0, 0
	for _, d := range view {
		if d.Imported {
			imported++
		} else {
			native++
		}
	}
	nulls := 0
	total := 0
	for _, d := range view {
		for _, k := range model.CanonicalMetrics {
			total++
			if d.Get(k) == nil {
				nulls++
			}
		}
	}
	missingPct := 0.0
	if total > 0 {
		missingPct = float64(nulls) / float64(total) * 100
	}
	return fmt.Sprintf("Analysed %d days (%d native band, %d imported). %.1f%% of canonical daily values are missing and were excluded — nothing is imputed.",
		len(view), native, imported, missingPct)
}

// metricLabel renders a snake_case metric key as a title-cased label without
// relying on the deprecated strings.Title helper.
func metricLabel(metric string) string {
	parts := strings.Split(strings.ReplaceAll(metric, "_", " "), " ")
	for i, p := range parts {
		if p == "" {
			continue
		}
		r := []rune(p)
		r[0] = unicode.ToUpper(r[0])
		parts[i] = string(r)
	}
	return strings.Join(parts, " ")
}

// priorStats returns the mean, sample SD and count for metric over calendar days
// in [date-28, date-1] relative to index i.
func priorStats(days []model.DayPoint, times []time.Time, i int, window int, metric string) (*float64, *float64, int) {
	if i < 0 || i >= len(days) || i >= len(times) {
		return nil, nil, 0
	}
	t := times[i]
	if t.IsZero() {
		return nil, nil, 0
	}
	start := t.AddDate(0, 0, -window)
	var vals []float64
	for j := 0; j < i; j++ {
		dj := times[j]
		if dj.IsZero() || dj.Before(start) || !dj.Before(t) {
			continue
		}
		if v := metricValue(days[j], metric); v != nil {
			vals = append(vals, *v)
		}
	}
	if len(vals) == 0 {
		return nil, nil, 0
	}
	return meanPtr(vals), sdPtr(vals), len(vals)
}

// trailingMean is the mean of metric over the last window calendar days up to
// and including index i (inclusive=true) or excluding i.
func trailingMean(days []model.DayPoint, times []time.Time, i, window int, metric string, inclusive bool) *float64 {
	if i < 0 || i >= len(days) || i >= len(times) {
		return nil
	}
	t := times[i]
	if t.IsZero() {
		return nil
	}
	start := t.AddDate(0, 0, -(window - 1))
	var vals []float64
	for j := 0; j <= i; j++ {
		dj := times[j]
		if dj.IsZero() || dj.Before(start) {
			continue
		}
		if !inclusive && j == i {
			continue
		}
		if v := metricValue(days[j], metric); v != nil {
			vals = append(vals, *v)
		}
	}
	return meanPtr(vals)
}

func ptr(v float64) *float64 { return &v }

func fptr(v *float64) string {
	if v == nil {
		return "n/a"
	}
	return fmt.Sprintf("%.1f", *v)
}
