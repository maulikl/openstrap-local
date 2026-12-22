package insights

import (
	"fmt"
	"math"
	"sort"
	"strings"

	"openstrap-local/internal/model"
)

// MetricImpact is one before/after metric comparison for an annotation.
type MetricImpact struct {
	Metric     string   `json:"metric"`
	BeforeMean *float64 `json:"beforeMean"`
	AfterMean  *float64 `json:"afterMean"`
	Delta      *float64 `json:"delta"`
	DeltaPct   *float64 `json:"deltaPct"`
	HedgesG    *float64 `json:"hedgesG"`
	DeltaSwc   *float64 `json:"deltaSwc"`
	CILow      *float64 `json:"ciLow"`
	CIHigh     *float64 `json:"ciHigh"`
	BeforeN    int      `json:"beforeN"`
	AfterN     int      `json:"afterN"`
}

// AnnotationImpact is the N-of-1 impact evaluation for one annotation.
type AnnotationImpact struct {
	AnnotationID  string                  `json:"annotationId"`
	Category      string                  `json:"category"`
	Title         string                  `json:"title"`
	Date          string                  `json:"date"`
	EndDate       string                  `json:"endDate,omitempty"`
	WashoutDays   int                     `json:"washoutDays"`
	BeforeFrom    string                  `json:"beforeFrom"`
	BeforeTo      string                  `json:"beforeTo"`
	AfterFrom     string                  `json:"afterFrom"`
	AfterTo       string                  `json:"afterTo"`
	BeforeN       int                     `json:"beforeN"`
	AfterN        int                     `json:"afterN"`
	RegimeCrossed bool                    `json:"regimeCrossed"`
	Metrics       map[string]MetricImpact `json:"metrics"`
	Verdict       string                  `json:"verdict"`
	Summary       string                  `json:"summary"`
}

var impactMetrics = []string{"readiness", "rmssd", "ln_rmssd", "rhr", "tst_min", "strain", "efficiency", "midsleep_sec"}

// EvaluateAnnotationImpact compares the days after an annotation with a prior
// baseline window, respecting provenance regimes and autocorrelation.
func EvaluateAnnotationImpact(days []model.DayPoint, ann model.Annotation) AnnotationImpact {
	cal := buildCalendar(days)
	out := AnnotationImpact{
		AnnotationID: ann.ID, Category: ann.Category, Title: ann.Title,
		Date: ann.Date, EndDate: ann.EndDate,
		Metrics: map[string]MetricImpact{},
	}
	// Determine after window.
	washout := 0
	out.WashoutDays = washout
	var afterFrom, afterTo, beforeFrom, beforeTo string
	if ann.EndDate != "" {
		afterFrom = dateAdd(ann.Date, washout)
		afterTo = ann.EndDate
		afterLen := daysBetween(afterFrom, afterTo) + 1
		if afterLen < 1 {
			afterLen = 1
		}
		baseLen := afterLen
		if baseLen < 14 {
			baseLen = 14
		}
		if baseLen > 28 {
			baseLen = 28
		}
		beforeTo = dateAdd(ann.Date, -1)
		beforeFrom = dateAdd(ann.Date, -baseLen)
	} else {
		afterFrom = dateAdd(ann.Date, 2)
		afterTo = dateAdd(ann.Date, 29)
		beforeFrom = dateAdd(ann.Date, -28)
		beforeTo = dateAdd(ann.Date, -1)
	}
	out.BeforeFrom, out.BeforeTo = beforeFrom, beforeTo
	out.AfterFrom, out.AfterTo = afterFrom, afterTo

	// Provenance crossing check across both windows.
	beforeRegimes := map[regimeKey]bool{}
	afterRegimes := map[regimeKey]bool{}
	for _, date := range calendarDates(beforeFrom, beforeTo) {
		if d, ok := cal[date]; ok && usableDay(d) {
			beforeRegimes[regimeOf(d)] = true
		}
	}
	for _, date := range calendarDates(afterFrom, afterTo) {
		if d, ok := cal[date]; ok && usableDay(d) {
			afterRegimes[regimeOf(d)] = true
		}
	}
	if len(beforeRegimes) > 0 && len(afterRegimes) > 0 {
		for bk := range beforeRegimes {
			for ak := range afterRegimes {
				if bk != ak {
					out.RegimeCrossed = true
				}
			}
		}
	}

	metricKeys := impactMetrics
	maxBefore, maxAfter := 0, 0
	for _, m := range metricKeys {
		before := impactValues(cal, beforeFrom, beforeTo, m)
		after := impactValues(cal, afterFrom, afterTo, m)
		mi := MetricImpact{Metric: m, BeforeN: len(before), AfterN: len(after)}
		if len(before) > 0 {
			if v, ok := mean(before); ok {
				mi.BeforeMean = ptr(v)
			}
		}
		if len(after) > 0 {
			if v, ok := mean(after); ok {
				mi.AfterMean = ptr(v)
			}
		}
		if mi.BeforeMean != nil && mi.AfterMean != nil {
			delta := *mi.AfterMean - *mi.BeforeMean
			mi.Delta = ptr(delta)
			if *mi.BeforeMean != 0 {
				mi.DeltaPct = ptr(delta / math.Abs(*mi.BeforeMean) * 100)
			}
			// Hedges' g with small-sample correction.
			if sb, okB := sd(before); okB {
				if sa, okA := sd(after); okA && len(before) >= 2 && len(after) >= 2 {
					pooled := math.Sqrt(((float64(len(before)-1) * sb * sb) + float64(len(after)-1)*sa*sa) / float64(len(before)+len(after)-2))
					if pooled > 0 {
						j := 1 - 3.0/(4.0*float64(len(before)+len(after))-9.0)
						mi.HedgesG = ptr(delta / pooled * j)
					}
					// Personal noise: half a baseline standard deviation.
					swc := 0.5 * sb
					if swc > 0 {
						mi.DeltaSwc = ptr(delta / swc)
					}
				}
				// Autocorrelation-aware (Newey-West) SE for the difference.
				if len(before) >= 2 && len(after) >= 2 {
					vb := neweyWestVarMean(before)
					va := neweyWestVarMean(after)
					se := math.Sqrt(math.Max(0, vb+va))
					if se > 0 {
						mi.CILow = ptr(delta - 1.96*se)
						mi.CIHigh = ptr(delta + 1.96*se)
					}
				}
			}
		}
		if len(before) > maxBefore {
			maxBefore = len(before)
		}
		if len(after) > maxAfter {
			maxAfter = len(after)
		}
		out.Metrics[m] = mi
	}
	out.BeforeN = maxBefore
	out.AfterN = maxAfter

	// Verdict.
	switch {
	case maxBefore < 7 || maxAfter < 3:
		out.Verdict = "Not enough days yet"
	case out.RegimeCrossed:
		out.Verdict = "Crosses sensor seam — interpret cautiously"
	default:
		out.Verdict = "Within normal day-to-day variation"
		for _, m := range metricKeys {
			mi := out.Metrics[m]
			if mi.DeltaSwc == nil || mi.CILow == nil || mi.CIHigh == nil {
				continue
			}
			excludesZero := *mi.CILow > 0 || *mi.CIHigh < 0
			if math.Abs(*mi.DeltaSwc) >= 1.0 && excludesZero {
				if isImprovement(m, *mi.Delta) {
					out.Verdict = "Meaningful improvement above personal noise"
					break
				}
				if isWorsening(m, *mi.Delta) {
					out.Verdict = "Meaningful change above personal noise"
					break
				}
			}
		}
	}
	out.Summary = impactSummary(out)
	return out
}

func impactValues(cal map[string]model.DayPoint, from, to, metric string) []float64 {
	var out []float64
	for _, date := range calendarDates(from, to) {
		d, ok := cal[date]
		if !ok || !usableDay(d) {
			continue
		}
		if metric == "midsleep_sec" {
			if v := midsleepSeconds(d); v != nil {
				out = append(out, *v)
			}
			continue
		}
		if v := metricValue(d, metric); v != nil {
			out = append(out, *v)
		}
	}
	return out
}

func neweyWestVarMean(vals []float64) float64 {
	n := len(vals)
	if n < 2 {
		return 0
	}
	m, _ := mean(vals)
	e := make([]float64, n)
	for i, v := range vals {
		e[i] = v - m
	}
	lag := 7
	if lag > n-1 {
		lag = n - 1
	}
	var gamma0 float64
	for _, x := range e {
		gamma0 += x * x
	}
	gamma0 /= float64(n)
	v := gamma0
	for l := 1; l <= lag; l++ {
		var g float64
		for i := l; i < n; i++ {
			g += e[i] * e[i-l]
		}
		g /= float64(n)
		w := 1 - float64(l)/float64(lag+1)
		v += 2 * w * g
	}
	if v < 0 {
		v = gamma0
	}
	return v / float64(n)
}

func isImprovement(metric string, delta float64) bool {
	switch metric {
	case "readiness", "rmssd", "ln_rmssd", "tst_min", "efficiency":
		return delta > 0
	case "rhr":
		return delta < 0
	}
	return false
}

func isWorsening(metric string, delta float64) bool {
	switch metric {
	case "readiness", "rmssd", "ln_rmssd", "tst_min", "efficiency":
		return delta < 0
	case "rhr":
		return delta > 0
	}
	return false
}

func impactSummary(imp AnnotationImpact) string {
	var parts []string
	if imp.RegimeCrossed {
		parts = append(parts, "This comparison crosses a sensor/provenance seam, so some of the difference may come from the device or algorithm change rather than the annotation.")
	}
	type namedDelta struct {
		name  string
		delta float64
		swc   *float64
	}
	var deltas []namedDelta
	for _, m := range impactMetrics {
		mi := imp.Metrics[m]
		if mi.Delta != nil {
			deltas = append(deltas, namedDelta{name: m, delta: *mi.Delta, swc: mi.DeltaSwc})
		}
	}
	sort.SliceStable(deltas, func(i, j int) bool { return math.Abs(deltas[i].delta) > math.Abs(deltas[j].delta) })
	limit := len(deltas)
	if limit > 3 {
		limit = 3
	}
	for i := 0; i < limit; i++ {
		d := deltas[i]
		s := fmt.Sprintf("%s %+.2f", d.name, d.delta)
		if d.swc != nil {
			s += fmt.Sprintf(" (%+.1f SWC)", *d.swc)
		}
		parts = append(parts, s)
	}
	if len(parts) == 0 {
		return imp.Verdict + ": there were not enough paired days with measurements in both windows."
	}
	return imp.Verdict + ". Largest changes: " + strings.Join(parts, ", ") + "."
}
