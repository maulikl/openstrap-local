package insights

import (
	"fmt"
	"math"
	"sort"
	"strings"

	"openstrap-local/internal/model"
)

// SleepTrendPoint is one day (or one aggregated week) of sleep architecture.
type SleepTrendPoint struct {
	Date       string   `json:"date"`
	TstMin     *float64 `json:"tstMin"`
	RemMin     *float64 `json:"remMin"`
	DeepMin    *float64 `json:"deepMin"`
	LightMin   *float64 `json:"lightMin"`
	Efficiency *float64 `json:"efficiency"`
}

// SleepArchitecture is the sleep, regularity and circadian block.
type SleepArchitecture struct {
	AvgTstMin              *float64          `json:"avgTstMin"`
	AvgRemPct              *float64          `json:"avgRemPct"`
	AvgDeepPct             *float64          `json:"avgDeepPct"`
	AvgEfficiency          *float64          `json:"avgEfficiency"`
	SleepDebt7dMin         *float64          `json:"sleepDebt7dMin"`
	ConsistencyScore       *float64          `json:"consistencyScore"`
	ConsistencyDays        int               `json:"consistencyDays"`
	ConsistencyCoveragePct *float64          `json:"consistencyCoveragePct"`
	Trend                  []SleepTrendPoint `json:"trend"`
	TrendGranularity       string            `json:"trendGranularity"`
	IntervalSRI            *float64          `json:"intervalSri"`
	SRIPairs               int               `json:"sriPairs"`
	SRIMethod              string            `json:"sriMethod"`
	IntervalSRI28d         *float64          `json:"intervalSri28d"`
	SRIPairs28d            int               `json:"sriPairs28d"`
	SocialJetlagMin        *float64          `json:"socialJetlagMin"`
	SocialJetlagFreeNights int               `json:"socialJetlagFreeNights"`
	SocialJetlagWorkNights int               `json:"socialJetlagWorkNights"`
	OnsetSdMin             *float64          `json:"onsetSdMin"`
	OffsetSdMin            *float64          `json:"offsetSdMin"`
	GrossDebt7dMin         *float64          `json:"grossDebt7dMin"`
	NetBalance14dMin       *float64          `json:"netBalance14dMin"`
	NetBalance28dMin       *float64          `json:"netBalance28dMin"`
	SleepNeedMin           *float64          `json:"sleepNeedMin"`
	SleepNeedSource        string            `json:"sleepNeedSource"`
	DeepPct28d             *float64          `json:"deepPct28d"`
	RemPct28d              *float64          `json:"remPct28d"`
	StageCaveat            string            `json:"stageCaveat"`
	Headline               string            `json:"headline"`
	WhatItMeans            string            `json:"whatItMeans"`
	WhatToTry              string            `json:"whatToTry"`
	Evidence               string            `json:"evidence,omitempty"`
}

func computeSleep(days, view []model.DayPoint) SleepArchitecture {
	out := SleepArchitecture{
		Trend: make([]SleepTrendPoint, 0), TrendGranularity: "day",
		SRIMethod: "interval", StageCaveat: "Wearable sleep-stage percentages are estimates from movement and heart-rate proxies and are lower-confidence than total sleep time.",
	}
	cal := buildCalendar(days)
	var tst, remPct, deepPct, eff []float64
	for _, d := range view {
		if t := metricValue(d, "tst_min"); t != nil {
			tst = append(tst, *t)
			if r := metricValue(d, "rem_min"); r != nil && *t > 0 {
				remPct = append(remPct, *r / *t * 100)
			}
			if dp := metricValue(d, "deep_min"); dp != nil && *t > 0 {
				deepPct = append(deepPct, *dp / *t * 100)
			}
		}
		if e := metricValue(d, "efficiency"); e != nil {
			eff = append(eff, *e)
		}
	}
	out.AvgTstMin = meanPtr(tst)
	out.AvgRemPct = meanPtr(remPct)
	out.AvgDeepPct = meanPtr(deepPct)
	out.AvgEfficiency = meanPtr(eff)

	if len(view) == 0 {
		out.Headline = "Not enough sleep data yet"
		out.WhatItMeans = "No sleep nights are recorded in this window yet."
		out.WhatToTry = "Wear your band overnight to start building sleep and body-clock insights."
		return out
	}
	latest := view[len(view)-1].Date

	// Personal sleep need: only trust an explicit sleep_need_min series when
	// there are at least two weeks of valid nights and its median is within a
	// realistic human range. Otherwise use the person's own 28-day median sleep
	// duration (clamped to a sane range), then an 8-hour default.
	need, needSource := resolveSleepNeed(view, cal, latest)
	out.SleepNeedMin = ptr(need)
	out.SleepNeedSource = needSource

	// 7-day gross sleep debt (existing field preserved) and net balances.
	var debt float64
	have7 := 0
	for _, date := range calendarDates(dateAdd(latest, -6), latest) {
		if d, ok := cal[date]; ok {
			if v := metricValue(d, "tst_min"); v != nil {
				have7++
				if *v < need {
					debt += need - *v
				}
			}
		}
	}
	if have7 > 0 {
		out.SleepDebt7dMin = ptr(debt)
		out.GrossDebt7dMin = ptr(debt)
	}
	out.NetBalance14dMin = netSleepBalance(cal, latest, 14, need)
	out.NetBalance28dMin = netSleepBalance(cal, latest, 28, need)

	// Calendar-aligned 28-day duration consistency.
	var recent []float64
	for _, date := range calendarDates(dateAdd(latest, -27), latest) {
		if d, ok := cal[date]; ok {
			if v := metricValue(d, "tst_min"); v != nil {
				recent = append(recent, *v)
			}
		}
	}
	out.ConsistencyDays = len(recent)
	if len(recent) > 0 {
		out.ConsistencyCoveragePct = ptr(float64(len(recent)) / 28.0 * 100)
	}
	if len(recent) >= 7 {
		if m, ok := mean(recent); ok && m > 0 {
			if s, ok2 := sd(recent); ok2 {
				score := clamp(100-(s/m*100), 0, 100)
				out.ConsistencyScore = ptr(math.Round(score))
			}
		}
	}

	// Interval-SRI over consecutive valid calendar days.
	pairs := sleepPairs(view, cal, "", latest, 0)
	if len(pairs) >= 7 {
		if sri, ok := mean(pairs); ok {
			out.IntervalSRI = ptr(sri)
			out.SRIPairs = len(pairs)
		}
	}
	pairs28 := sleepPairs(view, cal, dateAdd(latest, -27), latest, 28)
	if len(pairs28) >= 21 {
		if sri, ok := mean(pairs28); ok {
			out.IntervalSRI28d = ptr(sri)
			out.SRIPairs28d = len(pairs28)
		}
	}

	// Social jetlag: free nights (Sat/Sun wake dates) vs work nights.
	var freeMid, workMid []float64
	for _, d := range view {
		if !usableDay(d) {
			continue
		}
		mid := midsleepSeconds(d)
		if mid == nil {
			continue
		}
		t, ok := parseDate(d.Date)
		if !ok {
			continue
		}
		if t.Weekday() == 6 || t.Weekday() == 0 {
			freeMid = append(freeMid, *mid)
		} else {
			workMid = append(workMid, *mid)
		}
	}
	out.SocialJetlagFreeNights = len(freeMid)
	out.SocialJetlagWorkNights = len(workMid)
	if len(freeMid) >= 4 && len(workMid) >= 10 {
		fm, ok1 := circularMeanSeconds(freeMid)
		wm, ok2 := circularMeanSeconds(workMid)
		if ok1 && ok2 {
			diff := circularDiffSeconds(fm, wm) / 60.0
			if diff < 0 {
				diff = -diff
			}
			out.SocialJetlagMin = ptr(diff)
		}
	}

	// Onset / offset circular SD over the last 28 calendar days.
	var onsets, offsets []float64
	for _, date := range calendarDates(dateAdd(latest, -27), latest) {
		if d, ok := cal[date]; ok && usableDay(d) {
			if v := metricValue(d, "sleep_onset_sec"); v != nil {
				onsets = append(onsets, *v)
			}
			if v := metricValue(d, "sleep_offset_sec"); v != nil {
				offsets = append(offsets, *v)
			}
		}
	}
	if len(onsets) >= 20 {
		if s, ok := circularSDSeconds(onsets); ok {
			out.OnsetSdMin = ptr(s / 60.0)
		}
	}
	if len(offsets) >= 20 {
		if s, ok := circularSDSeconds(offsets); ok {
			out.OffsetSdMin = ptr(s / 60.0)
		}
	}

	// 28-day stage percentage medians.
	var d28, r28 []float64
	for _, date := range calendarDates(dateAdd(latest, -27), latest) {
		if d, ok := cal[date]; ok {
			if t := metricValue(d, "tst_min"); t != nil && *t > 0 {
				if v := metricValue(d, "deep_min"); v != nil {
					d28 = append(d28, *v / *t * 100)
				}
				if v := metricValue(d, "rem_min"); v != nil {
					r28 = append(r28, *v / *t * 100)
				}
			}
		}
	}
	out.DeepPct28d = medianPtr(d28)
	out.RemPct28d = medianPtr(r28)

	// Full-window sleep trend, weekly when the window is longer than 180 nights.
	var trendDays []model.DayPoint
	for _, d := range view {
		if d.Get("tst_min") != nil {
			trendDays = append(trendDays, d)
		}
	}
	if len(trendDays) > 180 || len(view) > 180 {
		out.TrendGranularity = "week"
		out.Trend = weeklySleepTrend(trendDays)
	} else {
		for _, d := range trendDays {
			out.Trend = append(out.Trend, SleepTrendPoint{
				Date: d.Date, TstMin: d.Get("tst_min"), RemMin: d.Get("rem_min"),
				DeepMin: d.Get("deep_min"), LightMin: d.Get("light_min"), Efficiency: d.Get("efficiency"),
			})
		}
	}
	out.Headline, out.WhatItMeans, out.WhatToTry = sleepNarrative(out)
	out.Evidence = sleepEvidence(out)
	return out
}

const (
	sleepNeedMinNights       = 14
	sleepNeedRealisticLowMin = 360.0 // 6h
	sleepNeedRealisticHiMin  = 570.0 // 9.5h
	personalNeedClampLowMin  = 390.0 // 6.5h
	personalNeedClampHiMin   = 540.0 // 9h
	defaultSleepNeedMin      = 480.0 // 8h
)

func resolveSleepNeed(view []model.DayPoint, cal map[string]model.DayPoint, latest string) (float64, string) {
	var needVals []float64
	for _, d := range view {
		if v := metricValue(d, "sleep_need_min"); v != nil && *v > 0 {
			needVals = append(needVals, *v)
		}
	}
	if len(needVals) >= sleepNeedMinNights {
		if m, ok := median(needVals); ok && m >= sleepNeedRealisticLowMin && m <= sleepNeedRealisticHiMin {
			return m, "sleep_need_min"
		}
	}
	var hist []float64
	for _, date := range calendarDates(dateAdd(latest, -27), latest) {
		if d, ok := cal[date]; ok {
			if v := metricValue(d, "tst_min"); v != nil && *v > 0 {
				hist = append(hist, *v)
			}
		}
	}
	if len(hist) >= 14 {
		if m, ok := median(hist); ok && m > 0 {
			return clamp(m, personalNeedClampLowMin, personalNeedClampHiMin), "personal_28d_median"
		}
	}
	return defaultSleepNeedMin, "default_8h"
}

func netSleepBalance(cal map[string]model.DayPoint, latest string, windowDays int, need float64) *float64 {
	var total float64
	n := 0
	for _, date := range calendarDates(dateAdd(latest, -(windowDays-1)), latest) {
		if d, ok := cal[date]; ok {
			if v := metricValue(d, "tst_min"); v != nil {
				total += *v - need
				n++
			}
		}
	}
	if n == 0 {
		return nil
	}
	return ptr(total)
}

func midsleepSeconds(d model.DayPoint) *float64 {
	if v := metricValue(d, "midsleep_sec"); v != nil {
		return v
	}
	onset := metricValue(d, "sleep_onset_sec")
	offset := metricValue(d, "sleep_offset_sec")
	if onset == nil || offset == nil {
		return nil
	}
	dur := math.Mod(*offset-*onset, 86400)
	if dur < 0 {
		dur += 86400
	}
	mid := math.Mod(*onset+dur/2, 86400)
	if mid < 0 {
		mid += 86400
	}
	return &mid
}

func sleepPairs(view []model.DayPoint, cal map[string]model.DayPoint, from, to string, maxDays int) []float64 {
	inWindow := func(date string) bool {
		if from != "" && date < from {
			return false
		}
		if to != "" && date > to {
			return false
		}
		return true
	}
	seen := make(map[string]bool, len(view))
	for _, d := range view {
		if inWindow(d.Date) {
			seen[d.Date] = true
		}
	}
	var out []float64
	for _, d := range view {
		if !seen[d.Date] || !usableDay(d) {
			continue
		}
		nextDate := dateAdd(d.Date, 1)
		if !seen[nextDate] {
			continue
		}
		nd, ok := cal[nextDate]
		if !ok || !usableDay(nd) {
			continue
		}
		o1 := metricValue(d, "sleep_onset_sec")
		f1 := metricValue(d, "sleep_offset_sec")
		o2 := metricValue(nd, "sleep_onset_sec")
		f2 := metricValue(nd, "sleep_offset_sec")
		if o1 == nil || f1 == nil || o2 == nil || f2 == nil {
			continue
		}
		sri := intervalPairSRI(*o1, *f1, *o2, *f2)
		out = append(out, sri)
	}
	return out
}

func intervalPairSRI(onset1, offset1, onset2, offset2 float64) float64 {
	dur1 := math.Mod(offset1-onset1, 86400)
	if dur1 < 0 {
		dur1 += 86400
	}
	dur2 := math.Mod(offset2-onset2, 86400)
	if dur2 < 0 {
		dur2 += 86400
	}
	segs1 := circularSegments(onset1, dur1)
	segs2 := circularSegments(onset2, dur2)
	var overlap float64
	for _, a := range segs1 {
		for _, b := range segs2 {
			lo := math.Max(a[0], b[0])
			hi := math.Min(a[1], b[1])
			if hi > lo {
				overlap += hi - lo
			}
		}
	}
	agreement := 86400 - dur1 - dur2 + 2*overlap
	sri := 200*(agreement/86400.0) - 100
	return clamp(sri, -100, 100)
}

func circularSegments(start, dur float64) [][2]float64 {
	if dur <= 0 {
		return nil
	}
	if dur >= 86400 {
		return [][2]float64{{0, 86400}}
	}
	end := start + dur
	if end <= 86400 {
		return [][2]float64{{start, end}}
	}
	return [][2]float64{{start, 86400}, {0, end - 86400}}
}

func weeklySleepTrend(days []model.DayPoint) []SleepTrendPoint {
	type bucket struct {
		key   string
		vals  map[string][]float64
		dates []string
	}
	buckets := map[string]*bucket{}
	var order []string
	for _, d := range days {
		t, ok := parseDate(d.Date)
		if !ok {
			continue
		}
		// Monday of the ISO week.
		wd := int(t.Weekday())
		if wd == 0 {
			wd = 7
		}
		key := t.AddDate(0, 0, -(wd - 1)).Format("2006-01-02")
		b := buckets[key]
		if b == nil {
			b = &bucket{key: key, vals: map[string][]float64{}}
			buckets[key] = b
			order = append(order, key)
		}
		for _, k := range []string{"tst_min", "rem_min", "deep_min", "light_min", "efficiency"} {
			if v := d.Get(k); v != nil {
				b.vals[k] = append(b.vals[k], *v)
			}
		}
	}
	sort.Strings(order)
	out := make([]SleepTrendPoint, 0, len(order))
	for _, key := range order {
		b := buckets[key]
		out = append(out, SleepTrendPoint{
			Date: key, TstMin: meanPtr(b.vals["tst_min"]), RemMin: meanPtr(b.vals["rem_min"]),
			DeepMin: meanPtr(b.vals["deep_min"]), LightMin: meanPtr(b.vals["light_min"]),
			Efficiency: meanPtr(b.vals["efficiency"]),
		})
	}
	return out
}

// fmtHoursMin renders a duration in minutes as human hours/minutes, e.g.
// 474 -> "7h 54m" and 80 -> "1h 20m". Negative durations keep a leading "-".
func fmtHoursMin(min float64) string {
	sign := ""
	if min < 0 {
		sign = "-"
		min = -min
	}
	total := int(math.Round(min))
	h := total / 60
	m := total % 60
	switch {
	case h == 0:
		return fmt.Sprintf("%s%dm", sign, m)
	case m == 0:
		return fmt.Sprintf("%s%dh", sign, h)
	default:
		return fmt.Sprintf("%s%dh %dm", sign, h, m)
	}
}

func sleepNarrative(s SleepArchitecture) (headline, whatItMeans, whatToTry string) {
	switch {
	case s.ConsistencyScore != nil && *s.ConsistencyScore < 60:
		headline = "Sleep timing and duration are quite variable"
	case s.SocialJetlagMin != nil && *s.SocialJetlagMin >= 60:
		headline = "Your body clock shifts noticeably on free days"
	case s.GrossDebt7dMin != nil && *s.GrossDebt7dMin >= 120:
		headline = "You are carrying a meaningful sleep debt this week"
	case s.AvgTstMin != nil:
		headline = fmt.Sprintf("Average sleep is %s per night", fmtHoursMin(*s.AvgTstMin))
	default:
		headline = "Sleep data is still building"
	}
	if s.AvgTstMin != nil {
		need := defaultSleepNeedMin
		if s.SleepNeedMin != nil {
			need = *s.SleepNeedMin
		}
		whatItMeans = fmt.Sprintf("You average %s asleep against a personal need of %s.", fmtHoursMin(*s.AvgTstMin), fmtHoursMin(need))
		switch {
		case s.GrossDebt7dMin != nil && *s.GrossDebt7dMin >= 120:
			whatItMeans += fmt.Sprintf(" The last 7 days add up to %s of shortfall.", fmtHoursMin(*s.GrossDebt7dMin))
		case s.ConsistencyScore != nil && *s.ConsistencyScore < 75:
			whatItMeans += fmt.Sprintf(" Night-to-night consistency is %.0f/100.", *s.ConsistencyScore)
		case s.SocialJetlagMin != nil && *s.SocialJetlagMin >= 60:
			whatItMeans += fmt.Sprintf(" Free-day sleep midpoint drifts %s later than work days.", fmtHoursMin(*s.SocialJetlagMin))
		}
	} else {
		whatItMeans = "Not enough nights yet to describe your sleep pattern."
	}
	if s.SocialJetlagMin != nil && *s.SocialJetlagMin >= 60 {
		whatToTry = "Shift your free-day wake time 20–30 min earlier toward your work-day time and get bright light soon after waking."
	} else if s.GrossDebt7dMin != nil && *s.GrossDebt7dMin >= 120 {
		whatToTry = "Protect an extra 30–45 min of sleep over the next 3–4 nights rather than trying to catch up all at once."
	} else if s.ConsistencyScore != nil && *s.ConsistencyScore < 75 {
		whatToTry = "Pick a 30-min window for bedtime and wake time and keep it steady across the week."
	} else {
		whatToTry = "Keep your current sleep schedule steady and re-check after another two weeks."
	}
	return
}

func sleepEvidence(s SleepArchitecture) string {
	var parts []string
	if s.AvgTstMin != nil {
		parts = append(parts, fmt.Sprintf("avg sleep %s", fmtHoursMin(*s.AvgTstMin)))
	}
	if s.SleepNeedMin != nil {
		parts = append(parts, fmt.Sprintf("need %s (%s)", fmtHoursMin(*s.SleepNeedMin), s.SleepNeedSource))
	}
	if s.GrossDebt7dMin != nil {
		parts = append(parts, fmt.Sprintf("7d shortfall %s", fmtHoursMin(*s.GrossDebt7dMin)))
	}
	if s.NetBalance14dMin != nil {
		parts = append(parts, fmt.Sprintf("14d net balance %s", fmtHoursMin(*s.NetBalance14dMin)))
	}
	if s.NetBalance28dMin != nil {
		parts = append(parts, fmt.Sprintf("28d net balance %s", fmtHoursMin(*s.NetBalance28dMin)))
	}
	if s.ConsistencyScore != nil {
		parts = append(parts, fmt.Sprintf("consistency %.0f/100 across %d/28 nights", *s.ConsistencyScore, s.ConsistencyDays))
	}
	if s.IntervalSRI != nil {
		parts = append(parts, fmt.Sprintf("sleep-window regularity %.0f/100 from %d pairs", *s.IntervalSRI, s.SRIPairs))
	}
	if s.SocialJetlagMin != nil {
		parts = append(parts, fmt.Sprintf("social jetlag %s (free %d, work %d)", fmtHoursMin(*s.SocialJetlagMin), s.SocialJetlagFreeNights, s.SocialJetlagWorkNights))
	}
	if s.OnsetSdMin != nil && s.OffsetSdMin != nil {
		parts = append(parts, fmt.Sprintf("onset SD %s, wake SD %s", fmtHoursMin(*s.OnsetSdMin), fmtHoursMin(*s.OffsetSdMin)))
	}
	if s.DeepPct28d != nil && s.RemPct28d != nil {
		parts = append(parts, fmt.Sprintf("28d stage medians deep %.0f%%, REM %.0f%%", *s.DeepPct28d, *s.RemPct28d))
	}
	return strings.Join(parts, "; ")
}

func joinSentences(parts []string) string {
	out := ""
	for i, p := range parts {
		if i > 0 {
			out += " "
		}
		out += p
	}
	return out
}
