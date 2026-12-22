package insights

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"openstrap-local/internal/model"
)

// WeeklyLoadPoint is one week of absolute training load.
type WeeklyLoadPoint struct {
	Week      string   `json:"week"`
	StartDate string   `json:"startDate"`
	EndDate   string   `json:"endDate"`
	Load      *float64 `json:"load"`
	Days      int      `json:"days"`
}

// ZonePolarizationStatus reports native session zone-minute availability.
type ZonePolarizationStatus struct {
	Available        bool     `json:"available"`
	Note             string   `json:"note"`
	Sessions         int      `json:"sessions"`
	LowIntensityMin  float64  `json:"lowIntensityMin"`
	ModerateMin      float64  `json:"moderateMin"`
	HighIntensityMin float64  `json:"highIntensityMin"`
	PolarizedIndex   *float64 `json:"polarizedIndex"`
}

// HRRStatus reports native session heart-rate recovery availability.
type HRRStatus struct {
	Available bool     `json:"available"`
	Note      string   `json:"note"`
	N         int      `json:"n"`
	AvgBpm    *float64 `json:"avgBpm"`
}

// VO2MaxStatus reports native session VO2max estimate availability.
type VO2MaxStatus struct {
	Available bool     `json:"available"`
	Note      string   `json:"note"`
	N         int      `json:"n"`
	Latest    *float64 `json:"latest"`
	Avg       *float64 `json:"avg"`
}

// LoadAnalysis is the longitudinal training-load and periodization block.
type LoadAnalysis struct {
	Date                 string                 `json:"date"`
	Ratio                *float64               `json:"ratio"`
	UncoupledRatio       *float64               `json:"uncoupledRatio"`
	UncoupledZone        string                 `json:"uncoupledZone"`
	Acute7d              *float64               `json:"acute7d"`
	Chronic28d           *float64               `json:"chronic28d"`
	UncoupledEWMA        *float64               `json:"uncoupledEwma"`
	EWMAAcute            *float64               `json:"ewmaAcute"`
	EWMAChronic          *float64               `json:"ewmaChronic"`
	EWMARatio            *float64               `json:"ewmaRatio"`
	EWMAWarmupOK         bool                   `json:"ewmaWarmupOk"`
	WeeklyLoad           *float64               `json:"weeklyLoad"`
	WeeklyLoadPercentile *float64               `json:"weeklyLoadPercentile"`
	WeeklyLoadDeltaPct   *float64               `json:"weeklyLoadDeltaPct"`
	Monotony             *float64               `json:"monotony"`
	FosterStrain         *float64               `json:"fosterStrain"`
	MonotonyP75          *float64               `json:"monotonyP75"`
	MonotonyFlagged      bool                   `json:"monotonyFlagged"`
	MonotonyFlag         bool                   `json:"monotonyFlag"`
	MonotonyStatus       string                 `json:"monotonyStatus"`
	WeeklySeries         []WeeklyLoadPoint      `json:"weeklySeries"`
	ZonePolarization     ZonePolarizationStatus `json:"zonePolarization"`
	HRR                  HRRStatus              `json:"hrr"`
	VO2Max               VO2MaxStatus           `json:"vo2max"`
	Headline             string                 `json:"headline"`
	WhatItMeans          string                 `json:"whatItMeans"`
	WhatToTry            string                 `json:"whatToTry"`
}

func computeLoadAnalysis(days, view []model.DayPoint, sessions []model.Session, tzOffsetMin int) LoadAnalysis {
	out := LoadAnalysis{
		WeeklySeries: make([]WeeklyLoadPoint, 0),
		ZonePolarization: ZonePolarizationStatus{
			Available: false, Note: "No session zone-minute data recorded yet (zone_min_json is empty).",
		},
		HRR:    HRRStatus{Available: false, Note: "No heart-rate recovery (hrr_bpm) values recorded in sessions yet."},
		VO2Max: VO2MaxStatus{Available: false, Note: "No VO2max estimates recorded in sessions yet."},
	}
	if len(view) == 0 {
		out.Headline = "No training load data yet"
		out.WhatItMeans = "There are no daily strain readings in this window yet."
		out.WhatToTry = "Keep wearing your band during the day so training load can accumulate."
		return out
	}
	cal := buildCalendar(days)
	target := view[len(view)-1]
	d := target.Date
	out.Date = d

	// Uncoupled 7:28 ratio within the same provenance regime.
	acuteVals := calendarValues(cal, dateAdd(d, -6), d, "strain", &target)
	chronicVals := calendarValues(cal, dateAdd(d, -34), dateAdd(d, -7), "strain", &target)
	if len(acuteVals) >= 5 {
		out.Acute7d = meanPtr(acuteVals)
	}
	if len(chronicVals) >= 20 {
		out.Chronic28d = meanPtr(chronicVals)
	}
	if out.Acute7d != nil && out.Chronic28d != nil && *out.Chronic28d > 0 {
		r := *out.Acute7d / *out.Chronic28d
		out.UncoupledRatio = ptr(r)
		out.Ratio = out.UncoupledRatio
		out.UncoupledZone = acwrZone(r)
	} else {
		out.UncoupledZone = "calibrating"
	}

	// Uncoupled EWMA: lambda_a=2/8, lambda_c=2/29, lagged C_ewma(d-7).
	computeEWMA(cal, target, &out)

	// Absolute weekly load, personal percentile and week-over-week delta.
	weekVals := calendarValues(cal, dateAdd(d, -6), d, "strain", &target)
	if len(weekVals) >= 5 {
		sum, _ := sumVals(weekVals)
		out.WeeklyLoad = ptr(sum)
		// Historical rolling 7-day sums in the same regime.
		var histSums []float64
		for _, day := range days {
			if !sameRegime(day, target) {
				continue
			}
			vals := calendarValues(cal, dateAdd(day.Date, -6), day.Date, "strain", &target)
			if len(vals) >= 5 {
				s, _ := sumVals(vals)
				histSums = append(histSums, s)
			}
		}
		if len(histSums) >= 7 {
			le := 0
			for _, s := range histSums {
				if s <= sum {
					le++
				}
			}
			out.WeeklyLoadPercentile = ptr(float64(le) / float64(len(histSums)) * 100)
		}
		prevVals := calendarValues(cal, dateAdd(d, -13), dateAdd(d, -7), "strain", &target)
		if len(prevVals) >= 5 {
			prevSum, _ := sumVals(prevVals)
			if prevSum > 0 {
				out.WeeklyLoadDeltaPct = ptr((sum - prevSum) / prevSum * 100)
			}
		}
	}

	// Foster monotony and strain index.
	if len(weekVals) >= 5 {
		if m, ok := mean(weekVals); ok {
			if s, ok2 := sd(weekVals); ok2 && s > 0 {
				mono := m / s
				sum, _ := sumVals(weekVals)
				out.Monotony = ptr(mono)
				out.FosterStrain = ptr(sum * mono)
			}
		}
	}
	// Personal p75 monotony after at least 4 weeks of history.
	var monotonyHist []float64
	for _, day := range days {
		if !sameRegime(day, target) {
			continue
		}
		vals := calendarValues(cal, dateAdd(day.Date, -6), day.Date, "strain", &target)
		if len(vals) >= 5 {
			if m, ok := mean(vals); ok {
				if s, ok2 := sd(vals); ok2 && s > 0 {
					monotonyHist = append(monotonyHist, m/s)
				}
			}
		}
	}
	spanDays := daysBetween(view[0].Date, d) + 1
	if spanDays >= 28 && len(monotonyHist) >= 14 {
		out.MonotonyP75 = quantilePtr(monotonyHist, 0.75)
		if out.Monotony != nil && out.MonotonyP75 != nil && *out.Monotony > *out.MonotonyP75 {
			out.MonotonyFlagged = true
			out.MonotonyFlag = true
			out.MonotonyStatus = "above_personal_p75"
		} else {
			out.MonotonyStatus = "normal"
		}
	} else {
		out.MonotonyStatus = "calibrating"
	}

	// Weekly load series for multi-month charting.
	out.WeeklySeries = buildWeeklyLoadSeries(view)

	// Native session columns.
	computeSessionStatuses(sessions, &out)

	out.Headline, out.WhatItMeans, out.WhatToTry = loadNarrative(out)
	return out
}

func sumVals(vals []float64) (float64, bool) {
	if len(vals) == 0 {
		return 0, false
	}
	var s float64
	for _, v := range vals {
		s += v
	}
	return s, true
}

func computeEWMA(cal map[string]model.DayPoint, target model.DayPoint, out *LoadAnalysis) {
	firstDate := ""
	chronicByDate := map[string]float64{}
	var acute, chronic float64
	have := false
	// Iterate all same-regime days present in the calendar in date order.
	var dates []string
	for date, day := range cal {
		if sameRegime(day, target) && metricValue(day, "strain") != nil {
			dates = append(dates, date)
		}
	}
	sort.Strings(dates)
	lambdaA := 2.0 / 8.0
	lambdaC := 2.0 / 29.0
	for _, date := range dates {
		if date > target.Date {
			break
		}
		day := cal[date]
		v := *metricValue(day, "strain")
		if !have {
			acute, chronic = v, v
			have = true
			firstDate = date
		} else {
			acute = lambdaA*v + (1-lambdaA)*acute
			chronic = lambdaC*v + (1-lambdaC)*chronic
		}
		chronicByDate[date] = chronic
	}
	if !have || firstDate == "" {
		return
	}
	out.EWMAAcute = ptr(acute)
	if daysBetween(firstDate, target.Date) < 28 {
		out.EWMAWarmupOK = false
		return
	}
	out.EWMAWarmupOK = true
	lagDate := dateAdd(target.Date, -7)
	// Use the chronic value recorded on or before d-7 (carry-forward across rest
	// days, never inventing a missing strain value).
	bestDate := ""
	for date := range chronicByDate {
		if date <= lagDate && (bestDate == "" || date > bestDate) {
			bestDate = date
		}
	}
	if bestDate == "" {
		return
	}
	lagged := chronicByDate[bestDate]
	out.EWMAChronic = ptr(lagged)
	if lagged > 0 {
		r := acute / lagged
		out.EWMARatio = ptr(r)
		out.UncoupledEWMA = out.EWMARatio
	}
}

func buildWeeklyLoadSeries(view []model.DayPoint) []WeeklyLoadPoint {
	type bucket struct {
		start, end string
		vals       []float64
	}
	buckets := map[string]*bucket{}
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
		b := buckets[key]
		if b == nil {
			b = &bucket{start: key, end: monday.AddDate(0, 0, 6).Format("2006-01-02")}
			buckets[key] = b
			keys = append(keys, key)
		}
		if v := metricValue(d, "strain"); v != nil {
			b.vals = append(b.vals, *v)
		}
	}
	sort.Strings(keys)
	out := make([]WeeklyLoadPoint, 0, len(keys))
	for _, key := range keys {
		b := buckets[key]
		pt := WeeklyLoadPoint{Week: key, StartDate: b.start, EndDate: b.end, Days: len(b.vals)}
		if len(b.vals) > 0 {
			sum, _ := sumVals(b.vals)
			pt.Load = ptr(sum)
		}
		out = append(out, pt)
	}
	return out
}

func parseZoneMinutes(raw string) map[string]float64 {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	var m map[string]float64
	if err := json.Unmarshal([]byte(raw), &m); err != nil || len(m) == 0 {
		return nil
	}
	return m
}

func computeSessionStatuses(sessions []model.Session, out *LoadAnalysis) {
	var low, mod, high float64
	zoneSessions := 0
	var hrrs, vo2s []float64
	var latestVO2 *float64
	latestVO2Ts := int64(-1)
	for _, s := range sessions {
		if z := parseZoneMinutes(s.ZoneMinJSON); z != nil {
			zoneSessions++
			for k, v := range z {
				switch strings.ToLower(strings.TrimSpace(k)) {
				case "z1", "zone1", "z2", "zone2":
					low += v
				case "z3", "zone3":
					mod += v
				case "z4", "zone4", "z5", "zone5":
					high += v
				}
			}
		}
		if s.HRR != nil {
			hrrs = append(hrrs, *s.HRR)
		}
		if s.VO2MaxEstimate != nil {
			vo2s = append(vo2s, *s.VO2MaxEstimate)
			if s.StartTs > latestVO2Ts {
				latestVO2Ts = s.StartTs
				v := *s.VO2MaxEstimate
				latestVO2 = &v
			}
		}
	}
	if zoneSessions > 0 {
		out.ZonePolarization.Available = true
		out.ZonePolarization.Sessions = zoneSessions
		out.ZonePolarization.LowIntensityMin = low
		out.ZonePolarization.ModerateMin = mod
		out.ZonePolarization.HighIntensityMin = high
		out.ZonePolarization.Note = fmt.Sprintf("Computed from %d session(s) with native zone minutes.", zoneSessions)
		if mod > 0 {
			out.ZonePolarization.PolarizedIndex = ptr((low + high) / mod)
		}
	}
	if len(hrrs) > 0 {
		out.HRR.Available = true
		out.HRR.N = len(hrrs)
		out.HRR.AvgBpm = meanPtr(hrrs)
		out.HRR.Note = fmt.Sprintf("Computed from %d session(s) with native HR recovery.", len(hrrs))
	}
	if len(vo2s) > 0 {
		out.VO2Max.Available = true
		out.VO2Max.N = len(vo2s)
		out.VO2Max.Avg = meanPtr(vo2s)
		out.VO2Max.Latest = latestVO2
		out.VO2Max.Note = fmt.Sprintf("Computed from %d session(s) with VO2max estimates.", len(vo2s))
	}
}

func loadNarrative(l LoadAnalysis) (headline, whatItMeans, whatToTry string) {
	switch {
	case l.UncoupledRatio != nil && l.UncoupledZone == "overreaching":
		headline = "Recent training load is spiking above your chronic base"
	case l.UncoupledRatio != nil && l.UncoupledZone == "undertraining":
		headline = "Training load is below your recent base"
	case l.UncoupledRatio != nil && l.UncoupledZone == "optimal":
		headline = "Training load is in a balanced range"
	case l.MonotonyFlagged:
		headline = "Training is monotonous and above your personal threshold"
	default:
		headline = "Training load is still calibrating"
	}
	var parts []string
	if l.UncoupledRatio != nil && l.Acute7d != nil && l.Chronic28d != nil {
		parts = append(parts, fmt.Sprintf("Your 7-day acute strain is %.1f against a same-sensor 28-day baseline of %.1f (ratio %.2f, %s).", *l.Acute7d, *l.Chronic28d, *l.UncoupledRatio, l.UncoupledZone))
	}
	if l.EWMARatio != nil {
		parts = append(parts, fmt.Sprintf("The uncoupled EWMA load ratio is %.2f.", *l.EWMARatio))
	}
	if l.WeeklyLoad != nil {
		s := fmt.Sprintf("This week's absolute strain load is %.1f", *l.WeeklyLoad)
		if l.WeeklyLoadPercentile != nil {
			s += fmt.Sprintf(" (around the %.0fth percentile of your history)", *l.WeeklyLoadPercentile)
		}
		if l.WeeklyLoadDeltaPct != nil {
			s += fmt.Sprintf(", %+.0f%% versus the previous week", *l.WeeklyLoadDeltaPct)
		}
		parts = append(parts, s+".")
	}
	if l.Monotony != nil {
		s := fmt.Sprintf("Training monotony is %.2f with a Foster strain index of %.0f.", *l.Monotony, ptrVal(l.FosterStrain))
		if l.MonotonyFlagged {
			s += " That is above your personal 75th percentile — lots of similar days with little easy/hard contrast."
		}
		parts = append(parts, s)
	}
	if !l.ZonePolarization.Available {
		parts = append(parts, "Native session zone minutes are not populated yet, so intensity-polarization analysis is unavailable.")
	} else {
		parts = append(parts, fmt.Sprintf("Native session zones show %.0f low, %.0f moderate and %.0f high-intensity minutes.", l.ZonePolarization.LowIntensityMin, l.ZonePolarization.ModerateMin, l.ZonePolarization.HighIntensityMin))
	}
	whatItMeans = joinSentences(parts)
	if whatItMeans == "" {
		whatItMeans = "There is not enough same-sensor strain history yet to judge load balance."
	}
	switch {
	case l.MonotonyFlagged:
		whatToTry = "Break up similar training days with one genuinely easy day or a different intensity, and avoid adding volume while monotony is high."
	case l.UncoupledZone == "overreaching":
		whatToTry = "Keep the next 5–7 days noticeably lighter and prioritize sleep so the 7-day load can settle back toward your 28-day base."
	case l.UncoupledZone == "undertraining":
		whatToTry = "If you feel recovered, add a modest session or two rather than a large jump."
	default:
		whatToTry = "Keep progressing gradually and aim to keep your 7-day load near your recent 28-day average."
	}
	return
}

func utcDateFromUnix(sec int64, tzOffsetMin int) string {
	return time.Unix(sec+int64(tzOffsetMin)*60, 0).UTC().Format("2006-01-02")
}
