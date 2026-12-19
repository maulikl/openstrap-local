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
	ID       string `json:"id"`
	Category string `json:"category"`
	Severity string `json:"severity"`
	Title    string `json:"title"`
	Metric   string `json:"metric"`
	Detail   string `json:"detail"`
	Evidence string `json:"evidence"`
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
	Date     string          `json:"date"`
	Severity string          `json:"severity"`
	Score    *float64        `json:"score"`
	Source   string          `json:"source"`
	Signals  []AnomalySignal `json:"signals"`
	Summary  string          `json:"summary"`
}

// Correlation is one lagged Pearson correlation.
type Correlation struct {
	XMetric        string   `json:"xMetric"`
	YMetric        string   `json:"yMetric"`
	LagDays        int      `json:"lagDays"`
	R              *float64 `json:"r"`
	N              int      `json:"n"`
	Strength       string   `json:"strength"`
	Direction      string   `json:"direction"`
	Interpretation string   `json:"interpretation"`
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

// SleepTrendPoint is one day of sleep architecture.
type SleepTrendPoint struct {
	Date       string   `json:"date"`
	TstMin     *float64 `json:"tstMin"`
	RemMin     *float64 `json:"remMin"`
	DeepMin    *float64 `json:"deepMin"`
	LightMin   *float64 `json:"lightMin"`
	Efficiency *float64 `json:"efficiency"`
}

// SleepArchitecture is the sleep block.
type SleepArchitecture struct {
	AvgTstMin        *float64          `json:"avgTstMin"`
	AvgRemPct        *float64          `json:"avgRemPct"`
	AvgDeepPct       *float64          `json:"avgDeepPct"`
	AvgEfficiency    *float64          `json:"avgEfficiency"`
	SleepDebt7dMin   *float64          `json:"sleepDebt7dMin"`
	ConsistencyScore *float64          `json:"consistencyScore"`
	Trend            []SleepTrendPoint `json:"trend"`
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
	RawTelemetryInsights analytics.TelemetrySummary `json:"rawTelemetryInsights"`
}

// Input is everything the deterministic engine needs.
type Input struct {
	Days        []model.DayPoint
	Sessions    []model.Session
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
	res.Anomalies = computeAnomalies(days, view, times, viewSet)
	res.Correlations = computeCorrelations(view)
	res.WeekdayPatterns = computeWeekdays(view, times[start:])
	res.WorkoutImpacts = computeWorkoutImpacts(days, in.Sessions, view, in.TZOffsetMin, times)
	res.SleepArchitecture = computeSleep(days, view)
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

func computeAnomalies(days, view []model.DayPoint, times []time.Time, viewSet map[string]struct{}) []Anomaly {
	out := make([]Anomaly, 0)
	for i := range days {
		d := days[i]
		if _, ok := viewSet[d.Date]; !ok {
			continue
		}
		type spec struct {
			metric    string
			operator  string
			threshold float64
		}
		specs := []spec{
			{"rhr", ">", 1.5},
			{"rmssd", "<", -1.2},
			{"resp_rate", ">", 1.5},
			{"readiness", "<", -1.5},
			{"skin_temp_z", ">", 1.5},
		}
		var signals []AnomalySignal
		score := 0.0
		for _, s := range specs {
			v := d.Get(s.metric)
			if v == nil {
				continue
			}
			base, sd, n := priorStats(days, times, i, 28, s.metric)
			if n < 7 || sd == nil || *sd == 0 {
				continue
			}
			z := (*v - *base) / *sd
			hit := (s.operator == ">" && z > s.threshold) || (s.operator == "<" && z < s.threshold)
			if !hit {
				continue
			}
			signals = append(signals, AnomalySignal{Metric: s.metric, Value: v, Baseline: base, ZScore: ptr(z)})
			score += math.Abs(z)
		}
		if len(signals) < 2 {
			continue
		}
		severity := "watch"
		if score >= 3.5 || hasReadinessAlert(signals) {
			severity = "alert"
		}
		var parts []string
		for _, s := range signals {
			parts = append(parts, fmt.Sprintf("%s %+.1fz", strings.ToUpper(s.Metric), *s.ZScore))
		}
		out = append(out, Anomaly{
			Date: d.Date, Severity: severity, Score: ptr(score), Source: d.Source,
			Signals: signals, Summary: strings.Join(parts, ", "),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	if len(out) > 30 {
		out = out[:30]
	}
	return out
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

func computeCorrelations(view []model.DayPoint) []Correlation {
	pairs := []pair{
		{"strain", "rmssd", 1},
		{"strain", "readiness", 1},
		{"tst_min", "readiness", 0},
		{"deep_min", "rmssd", 0},
		{"efficiency", "readiness", 0},
		{"rhr", "rmssd", 0},
	}
	out := make([]Correlation, 0)
	for _, p := range pairs {
		var xs, ys []float64
		for i := 0; i+p.lag < len(view); i++ {
			x := view[i].Get(p.x)
			y := view[i+p.lag].Get(p.y)
			if x == nil || y == nil {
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
		lagTxt := "same day"
		if p.lag == 1 {
			lagTxt = "next day"
		}
		out = append(out, Correlation{
			XMetric: p.x, YMetric: p.y, LagDays: p.lag, R: ptr(r), N: len(xs),
			Strength: strength, Direction: direction,
			Interpretation: fmt.Sprintf("%s %s is %sly associated with %s %s (r=%.2f, n=%d).",
				p.x, "today", direction, p.y, lagTxt, r, len(xs)),
		})
	}
	return out
}

func pearson(xs, ys []float64) (float64, bool) {
	n := float64(len(xs))
	var sx, sy float64
	for i := range xs {
		sx += xs[i]
		sy += ys[i]
	}
	mx, my := sx/n, sy/n
	var num, dx2, dy2 float64
	for i := range xs {
		dx := xs[i] - mx
		dy := ys[i] - my
		num += dx * dy
		dx2 += dx * dx
		dy2 += dy * dy
	}
	if dx2 == 0 || dy2 == 0 {
		return 0, false
	}
	return num / math.Sqrt(dx2*dy2), true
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
			if v := d.Get(k); v != nil {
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
			if v := nd.Get("readiness"); v != nil {
				a.readinessDelta = append(a.readinessDelta, *v-*base)
			}
		}
		if base, _, n := priorStats(days, times, idx, 28, "rmssd"); n >= 7 && *base != 0 {
			if v := nd.Get("rmssd"); v != nil {
				a.hrvPctDelta = append(a.hrvPctDelta, (*v-*base) / *base * 100)
			}
		}
		if base, _, n := priorStats(days, times, idx, 28, "rhr"); n >= 7 {
			if v := nd.Get("rhr"); v != nil {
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

// --- sleep ---

func computeSleep(days, view []model.DayPoint) SleepArchitecture {
	out := SleepArchitecture{Trend: make([]SleepTrendPoint, 0)}
	var tst, remPct, deepPct, eff []float64
	for _, d := range view {
		t := d.Get("tst_min")
		if t != nil {
			tst = append(tst, *t)
			if r := d.Get("rem_min"); r != nil && *t > 0 {
				remPct = append(remPct, *r / *t * 100)
			}
			if dp := d.Get("deep_min"); dp != nil && *t > 0 {
				deepPct = append(deepPct, *dp / *t * 100)
			}
		}
		if e := d.Get("efficiency"); e != nil {
			eff = append(eff, *e)
		}
	}
	out.AvgTstMin = meanPtr(tst)
	out.AvgRemPct = meanPtr(remPct)
	out.AvgDeepPct = meanPtr(deepPct)
	out.AvgEfficiency = meanPtr(eff)

	// Sleep debt: last 7 calendar days ending at the latest day.
	if len(view) > 0 {
		last := view[len(view)-1].Date
		debt := 0.0
		have := 0
		need := 480.0
		// Personal baseline, if higher than 480.
		if len(days) > 28 {
			var hist []float64
			for i := len(days) - 29; i < len(days)-1; i++ {
				if v := days[i].Get("tst_min"); v != nil {
					hist = append(hist, *v)
				}
			}
			if m := meanPtr(hist); m != nil && *m > need {
				need = *m
			}
		}
		viewByDate := make(map[string]model.DayPoint, len(view))
		for _, d := range view {
			viewByDate[d.Date] = d
		}
		if lastT, err := time.Parse("2006-01-02", last); err == nil {
			for back := 0; back < 7; back++ {
				d := lastT.AddDate(0, 0, -back).Format("2006-01-02")
				dp, ok := viewByDate[d]
				if !ok {
					continue
				}
				v := dp.Get("tst_min")
				if v == nil {
					continue
				}
				have++
				if *v < need {
					debt += need - *v
				}
			}
		}
		if have > 0 {
			out.SleepDebt7dMin = ptr(debt)
		}
	}
	// Consistency over the last 28 days available.
	var recent []float64
	for i := len(view) - 1; i >= 0 && len(recent) < 28; i-- {
		if v := view[i].Get("tst_min"); v != nil {
			recent = append(recent, *v)
		}
	}
	if len(recent) >= 7 {
		if m := meanPtr(recent); m != nil && *m > 0 {
			if sd := sdPtr(recent); sd != nil {
				score := 100 - (*sd / *m * 100)
				if score < 0 {
					score = 0
				}
				if score > 100 {
					score = 100
				}
				out.ConsistencyScore = ptr(math.Round(score))
			}
		}
	}
	// Trend: last 30 days of the reporting window.
	start := 0
	if len(view) > 30 {
		start = len(view) - 30
	}
	for _, d := range view[start:] {
		if d.Get("tst_min") == nil {
			continue
		}
		out.Trend = append(out.Trend, SleepTrendPoint{
			Date: d.Date, TstMin: d.Get("tst_min"), RemMin: d.Get("rem_min"),
			DeepMin: d.Get("deep_min"), LightMin: d.Get("light_min"), Efficiency: d.Get("efficiency"),
		})
	}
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
			Evidence: fmt.Sprintf("%s: acute7d=%.2f, chronic28d=%.2f, ratio=%.2f", c.Date, *c.Acute7d, *c.Chronic28d, *c.Ratio),
		})
	}
	if len(res.Anomalies) > 0 {
		a := res.Anomalies[0]
		sev := "info"
		switch a.Severity {
		case "alert":
			sev = "alert"
		case "watch":
			sev = "warning"
		}
		cards = append(cards, InsightCard{
			ID: "anomaly-latest", Category: "anomaly", Severity: sev,
			Title:  fmt.Sprintf("Recovery signals diverged on %s", a.Date),
			Metric: "readiness", Detail: a.Summary,
			Evidence: fmt.Sprintf("%s (%s), combined score %.1f", a.Date, a.Source, *a.Score),
		})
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
			Evidence: fmt.Sprintf("Pearson r=%.2f, n=%d, lag=%d day(s)", *best.R, best.N, best.LagDays),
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
		cards = append(cards, InsightCard{
			ID: "sleep-debt", Category: "sleep", Severity: sev,
			Title:  fmt.Sprintf("%.0f min of sleep debt over 7 days", debt),
			Metric: "tst_min", Detail: "Compared with a personal nightly need of at least 480 minutes.",
			Evidence: fmt.Sprintf("7-day deficit %.0f min; average TST %s min", debt, fptr(res.SleepArchitecture.AvgTstMin)),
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
			Evidence: fmt.Sprintf("28-day duration consistency score %.0f", score),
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
			Evidence: fmt.Sprintf("next-day readiness delta %.1f vs pre-session 28-day baseline", *worst.NextDayReadinessDelta),
		})
	}
	// RHR and HRV vs baseline on the latest day.
	if len(view) > 0 {
		latest := view[len(view)-1]
		idx := len(days) - 1
		if b, sd, n := priorStats(days, times, idx, 28, "rhr"); n >= 7 && sd != nil && *sd > 0 {
			if v := latest.Get("rhr"); v != nil {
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
					Evidence: fmt.Sprintf("%s: rhr=%.0f, baseline=%.1f, z=%+.1f", latest.Date, *v, *b, z),
				})
			}
		}
		if b, sd, n := priorStats(days, times, idx, 28, "rmssd"); n >= 7 && sd != nil && *sd > 0 {
			if v := latest.Get("rmssd"); v != nil {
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
					Evidence: fmt.Sprintf("%s: rmssd=%.0f, baseline=%.1f, z=%+.1f", latest.Date, *v, *b, z),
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
		})
	}
	sort.SliceStable(cards, func(i, j int) bool {
		return severityRank(cards[i].Severity) < severityRank(cards[j].Severity)
	})
	return cards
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
		if v := days[j].Get(metric); v != nil {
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
		if v := days[j].Get(metric); v != nil {
			vals = append(vals, *v)
		}
	}
	return meanPtr(vals)
}

func meanPtr(vals []float64) *float64 {
	if len(vals) == 0 {
		return nil
	}
	var s float64
	for _, v := range vals {
		s += v
	}
	m := s / float64(len(vals))
	return &m
}

func sdPtr(vals []float64) *float64 {
	if len(vals) < 2 {
		return nil
	}
	m := 0.0
	for _, v := range vals {
		m += v
	}
	m /= float64(len(vals))
	var s float64
	for _, v := range vals {
		d := v - m
		s += d * d
	}
	sd := math.Sqrt(s / float64(len(vals)-1))
	return &sd
}

func ptr(v float64) *float64 { return &v }

func fptr(v *float64) string {
	if v == nil {
		return "n/a"
	}
	return fmt.Sprintf("%.1f", *v)
}
