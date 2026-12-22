package insights

import (
	"fmt"
	"math"
	"sort"

	"openstrap-local/internal/model"
)

// AllostaticLoad is a 28-day rolling proxy for cumulative physiological strain.
type AllostaticLoad struct {
	Date          string   `json:"date"`
	Score         *float64 `json:"score"`
	Percentile90d *float64 `json:"percentile90d"`
	Status        string   `json:"status"`
	Days          int      `json:"days"`
	Note          string   `json:"note"`
	WhatItMeans   string   `json:"whatItMeans"`
}

type robustSignalSpec struct {
	Metric    string
	Direction int // +1 means higher is hostile, -1 means lower is hostile
	Floor     float64
}

var robustSignalSpecs = []robustSignalSpec{
	{Metric: "rhr", Direction: 1, Floor: 1.0},
	{Metric: "ln_rmssd", Direction: -1, Floor: 0.03},
	{Metric: "resp_rate", Direction: 1, Floor: 0.4},
	{Metric: "skin_temp_z", Direction: 1, Floor: 0.15},
	{Metric: "brv_cv", Direction: 1, Floor: 0.05},
	{Metric: "dip_pct", Direction: -1, Floor: 0.5},
}

// robustHostileZ computes the robust median/MAD z-score for one day relative
// to the same provenance regime's prior 28 days (requiring >=14 prior days).
// Positive values always mean "more hostile" in the spec's direction.
func robustHostileZ(cal map[string]model.DayPoint, day model.DayPoint, spec robustSignalSpec) (hostileZ float64, value float64, baseline float64, ok bool) {
	v := metricValue(day, spec.Metric)
	if v == nil {
		return 0, 0, 0, false
	}
	// Prior 28 calendar days, excluding the current day, same regime.
	vals := calendarValues(cal, dateAdd(day.Date, -28), dateAdd(day.Date, -1), spec.Metric, &day)
	if len(vals) < 14 {
		return 0, 0, 0, false
	}
	med, madSigma, okStats := robustStats(vals)
	if !okStats {
		return 0, 0, 0, false
	}
	sigma := math.Max(madSigma, spec.Floor)
	if sigma <= 0 {
		return 0, 0, 0, false
	}
	z := (*v - med) / sigma
	if spec.Direction < 0 {
		z = -z
	}
	return z, *v, med, true
}

// robustSignedZ returns the raw signed z-score (for display alongside a
// hostile-direction signal).
func robustSignedZ(cal map[string]model.DayPoint, day model.DayPoint, spec robustSignalSpec) (signedZ float64, value float64, baseline float64, ok bool) {
	z, v, base, ok := robustHostileZ(cal, day, spec)
	if !ok {
		return 0, 0, 0, false
	}
	if spec.Direction < 0 {
		z = -z
	}
	return z, v, base, true
}

func dailyHostileBurden(cal map[string]model.DayPoint, day model.DayPoint) (float64, int) {
	var zs []float64
	for _, spec := range robustSignalSpecs {
		if z, _, _, ok := robustHostileZ(cal, day, spec); ok {
			if z > 0 {
				zs = append(zs, z)
			} else {
				zs = append(zs, 0)
			}
		}
	}
	if len(zs) == 0 {
		return 0, 0
	}
	m, _ := mean(zs)
	return m, len(zs)
}

func computeAllostatic(days, view []model.DayPoint) AllostaticLoad {
	out := AllostaticLoad{Status: "calibrating"}
	if len(view) == 0 {
		out.Note = "No data yet."
		out.WhatItMeans = "There are not enough recovery signals yet to estimate cumulative strain."
		return out
	}
	cal := buildCalendar(days)
	latest := view[len(view)-1]
	out.Date = latest.Date
	// 28-day rolling mean of daily hostile burden.
	var burdens []float64
	for _, date := range calendarDates(dateAdd(latest.Date, -27), latest.Date) {
		if d, ok := cal[date]; ok && usableDay(d) {
			if b, n := dailyHostileBurden(cal, d); n > 0 {
				burdens = append(burdens, b)
			}
		}
	}
	out.Days = len(burdens)
	if len(burdens) < 7 {
		out.Note = fmt.Sprintf("Calibrating: %d of at least 7 days with recovery signals.", len(burdens))
		out.WhatItMeans = "A few more days of HRV, resting heart rate and breathing data are needed before a 28-day allostatic load proxy is meaningful."
		return out
	}
	meanBurden, _ := mean(burdens)
	score := clamp(meanBurden*25, 0, 100)
	out.Score = ptr(score)
	switch {
	case score < 20:
		out.Status = "low"
	case score < 50:
		out.Status = "moderate"
	default:
		out.Status = "elevated"
	}
	// Percentile only after at least 90 days of history.
	if len(days) >= 90 {
		var histScores []float64
		for _, day := range days {
			if !usableDay(day) {
				continue
			}
			var bs []float64
			for _, date := range calendarDates(dateAdd(day.Date, -27), day.Date) {
				if d, ok := cal[date]; ok && usableDay(d) {
					if b, n := dailyHostileBurden(cal, d); n > 0 {
						bs = append(bs, b)
					}
				}
			}
			if len(bs) >= 7 {
				m, _ := mean(bs)
				histScores = append(histScores, clamp(m*25, 0, 100))
			}
		}
		if len(histScores) >= 30 {
			sort.Float64s(histScores)
			le := 0
			for _, s := range histScores {
				if s <= score {
					le++
				}
			}
			out.Percentile90d = ptr(float64(le) / float64(len(histScores)) * 100)
		}
	}
	out.Note = fmt.Sprintf("28-day rolling hostile-signal proxy from %d days with data.", len(burdens))
	switch out.Status {
	case "low":
		out.WhatItMeans = fmt.Sprintf("Your recovery signals are mostly close to your personal baselines (allostatic proxy %.0f/100).", score)
	case "moderate":
		out.WhatItMeans = fmt.Sprintf("Several recovery signals are mildly above your usual range (allostatic proxy %.0f/100). This is a prompt to protect sleep and recovery, not a diagnosis.", score)
	default:
		out.WhatItMeans = fmt.Sprintf("Multiple recovery signals are persistently above your usual range (allostatic proxy %.0f/100). Consider a lighter week and check in with a clinician if you feel unwell.", score)
	}
	return out
}
