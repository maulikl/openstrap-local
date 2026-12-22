package insights

import (
	"fmt"
	"math"
	"strings"

	"openstrap-local/internal/model"
)

// DipTracker reports native-only nocturnal dipping calibration status.
type DipTracker struct {
	Available bool     `json:"available"`
	Nights    int      `json:"nights"`
	Required  int      `json:"required"`
	Median7d  *float64 `json:"median7d"`
	Median    *float64 `json:"median"`
	Dipper    bool     `json:"dipper"`
	Status    string   `json:"status"`
	Note      string   `json:"note"`
}

// PRSATracker reports native-only PRSA-DC calibration status.
type PRSATracker struct {
	Available bool     `json:"available"`
	Nights    int      `json:"nights"`
	Required  int      `json:"required"`
	Median    *float64 `json:"median"`
	Status    string   `json:"status"`
	Note      string   `json:"note"`
}

// AutonomicSummary is the calendar-aligned HRV / resting-heart-rate block.
type AutonomicSummary struct {
	Date            string      `json:"date"`
	Regime          string      `json:"regime"`
	LnRMSSD7d       *float64    `json:"lnRmssd7d"`
	Baseline60d     *float64    `json:"baseline60d"`
	Baseline90d     *float64    `json:"baseline90d"`
	Baseline60Sd    *float64    `json:"baseline60Sd"`
	SWC             *float64    `json:"swc"`
	ZScore          *float64    `json:"zScore"`
	CV7             *float64    `json:"cv7"`
	BaselineCV      *float64    `json:"baselineCv"`
	RHR7            *float64    `json:"rhr7"`
	RHRBaseline60d  *float64    `json:"rhrBaseline60d"`
	RHRBaseline60Sd *float64    `json:"rhrBaseline60Sd"`
	RHRZScore       *float64    `json:"rhrZScore"`
	Pattern         string      `json:"pattern"`
	Calibrating     bool        `json:"calibrating"`
	N7              int         `json:"n7"`
	N60             int         `json:"n60"`
	N90             int         `json:"n90"`
	DipPct          DipTracker  `json:"dipPct"`
	PRSADC          PRSATracker `json:"prsaDc"`
	Headline        string      `json:"headline"`
	WhatItMeans     string      `json:"whatItMeans"`
	WhatToTry       string      `json:"whatToTry"`
}

func computeAutonomic(days, view []model.DayPoint) AutonomicSummary {
	out := AutonomicSummary{Pattern: "calibrating", Calibrating: true}
	if len(view) == 0 {
		out.Headline = "Not enough data yet for a recovery pattern"
		out.WhatItMeans = "We need at least a week of HRV and resting heart-rate readings to compare today with your own baseline."
		out.WhatToTry = "Keep wearing your band overnight so we can build your personal baseline."
		out.DipPct = DipTracker{Required: 14, Status: "calibrating", Note: "Needs 14 native nights of dip_pct."}
		out.PRSADC = PRSATracker{Required: 28, Status: "calibrating", Note: "Needs 28 native nights of PRSA-DC."}
		return out
	}
	cal := buildCalendar(days)
	target := view[len(view)-1]
	out.Date = target.Date
	out.Regime = regimeLabel(regimeOf(target))
	d := target.Date

	ln7Vals := calendarValues(cal, dateAdd(d, -6), d, "ln_rmssd", &target)
	out.N7 = len(ln7Vals)
	if len(ln7Vals) >= 4 {
		out.LnRMSSD7d = meanPtr(ln7Vals)
		if s, ok := sd(ln7Vals); ok && out.LnRMSSD7d != nil {
			if m, _ := mean(ln7Vals); m != 0 {
				out.CV7 = ptr(s / math.Abs(m) * 100)
			}
		}
	}
	base60 := calendarValues(cal, dateAdd(d, -66), dateAdd(d, -7), "ln_rmssd", &target)
	out.N60 = len(base60)
	var base60Sd *float64
	if len(base60) >= 30 {
		out.Baseline60d = meanPtr(base60)
		base60Sd = sdPtr(base60)
		out.Baseline60Sd = base60Sd
		if m, ok := mean(base60); ok && m != 0 {
			if s, ok2 := sd(base60); ok2 {
				out.BaselineCV = ptr(s / math.Abs(m) * 100)
			}
		}
	}
	base90 := calendarValues(cal, dateAdd(d, -96), dateAdd(d, -7), "ln_rmssd", &target)
	out.N90 = len(base90)
	if len(base90) >= 45 {
		out.Baseline90d = meanPtr(base90)
	}
	baseForSwc := out.Baseline60d
	sdForSwc := base60Sd
	if baseForSwc == nil && out.Baseline90d != nil {
		baseForSwc = out.Baseline90d
		sdForSwc = sdPtr(base90)
	}
	if sdForSwc != nil {
		out.SWC = ptr(0.5 * *sdForSwc)
	}
	if out.LnRMSSD7d != nil && out.Baseline60d != nil && base60Sd != nil && *base60Sd > 0 {
		out.ZScore = ptr((*out.LnRMSSD7d - *out.Baseline60d) / *base60Sd)
	}

	rhr7Vals := calendarValues(cal, dateAdd(d, -6), d, "rhr", &target)
	if len(rhr7Vals) >= 4 {
		out.RHR7 = meanPtr(rhr7Vals)
	}
	rhrBase := calendarValues(cal, dateAdd(d, -66), dateAdd(d, -7), "rhr", &target)
	if len(rhrBase) >= 20 {
		out.RHRBaseline60d = meanPtr(rhrBase)
		out.RHRBaseline60Sd = sdPtr(rhrBase)
		if out.RHR7 != nil && out.RHRBaseline60Sd != nil && *out.RHRBaseline60Sd > 0 {
			out.RHRZScore = ptr((*out.RHR7 - *out.RHRBaseline60d) / *out.RHRBaseline60Sd)
		}
	}

	// Plews / Buchheit pattern state.
	if out.LnRMSSD7d == nil || out.Baseline60d == nil || out.SWC == nil || base60Sd == nil {
		out.Pattern = "calibrating"
		out.Calibrating = true
	} else {
		out.Calibrating = false
		margin := *out.SWC
		if margin < 0.01 {
			margin = 0.01
		}
		below := *out.LnRMSSD7d < *out.Baseline60d-margin
		above := *out.LnRMSSD7d > *out.Baseline60d+margin
		rhrUp := false
		if out.RHR7 != nil && out.RHRBaseline60d != nil {
			rhrUp = *out.RHR7 > *out.RHRBaseline60d+1.0
		}
		cvHigh := false
		if out.CV7 != nil && out.BaselineCV != nil && *out.BaselineCV > 0.1 {
			cvHigh = *out.CV7 > *out.BaselineCV*1.25
		}
		switch {
		case below && (rhrUp || cvHigh):
			out.Pattern = "maladaptation_watch"
		case above || cvHigh || below:
			out.Pattern = "overload_watch"
		default:
			out.Pattern = "adapted"
		}
	}

	// Native-only calibration trackers.
	out.DipPct = computeDipTracker(cal, d)
	out.PRSADC = computePRSATracker(cal, d)
	out.Headline, out.WhatItMeans, out.WhatToTry = autonomicNarrative(out)
	return out
}

func computeDipTracker(cal map[string]model.DayPoint, latestDate string) DipTracker {
	tr := DipTracker{Required: 14, Status: "calibrating", Note: "Needs 14 native nights of dip_pct to classify dipping."}
	var vals28 []float64
	start := dateAdd(latestDate, -27)
	end, ok := parseDate(latestDate)
	if !ok {
		return tr
	}
	st, ok2 := parseDate(start)
	if !ok2 {
		return tr
	}
	for t := st; !t.After(end); t = t.AddDate(0, 0, 1) {
		d, ok := cal[t.Format("2006-01-02")]
		if !ok || d.Imported {
			continue
		}
		if v := metricValue(d, "dip_pct"); v != nil {
			vals28 = append(vals28, *v)
		}
	}
	tr.Nights = len(vals28)
	tr.Median = medianPtr(vals28)
	var native7 []float64
	for _, date := range calendarDates(dateAdd(latestDate, -6), latestDate) {
		if d, ok := cal[date]; ok && !d.Imported {
			if v := metricValue(d, "dip_pct"); v != nil {
				native7 = append(native7, *v)
			}
		}
	}
	tr.Median7d = medianPtr(native7)
	if tr.Nights >= tr.Required && tr.Median7d != nil {
		tr.Available = true
		tr.Dipper = *tr.Median7d >= 10
		if tr.Dipper {
			tr.Status = "dipper"
			tr.Note = "7-day median nocturnal dip is at least 10% (normal dipper pattern)."
		} else {
			tr.Status = "non_dipper"
			tr.Note = "7-day median nocturnal dip is below 10% (non-dipper pattern)."
		}
	} else if tr.Nights > 0 {
		tr.Note = fmt.Sprintf("Calibrating: %d of %d native nights with dip_pct.", tr.Nights, tr.Required)
	}
	return tr
}

func calendarDates(from, to string) []string {
	start, ok1 := parseDate(from)
	end, ok2 := parseDate(to)
	if !ok1 || !ok2 || end.Before(start) {
		return nil
	}
	var out []string
	for t := start; !t.After(end); t = t.AddDate(0, 0, 1) {
		out = append(out, t.Format("2006-01-02"))
	}
	return out
}

func computePRSATracker(cal map[string]model.DayPoint, latestDate string) PRSATracker {
	tr := PRSATracker{Required: 28, Status: "calibrating", Note: "Needs 28 native nights of PRSA-DC to calibrate."}
	var vals []float64
	for _, date := range calendarDates(dateAdd(latestDate, -27), latestDate) {
		d, ok := cal[date]
		if !ok || d.Imported {
			continue
		}
		if v := metricValue(d, "prsa_dc"); v != nil {
			vals = append(vals, *v)
		}
	}
	tr.Nights = len(vals)
	tr.Median = medianPtr(vals)
	if tr.Nights >= tr.Required {
		tr.Available = true
		tr.Status = "calibrated"
		tr.Note = fmt.Sprintf("Calibrated from %d native nights of PRSA-DC.", tr.Nights)
	} else if tr.Nights > 0 {
		tr.Note = fmt.Sprintf("Calibrating: %d of %d native nights with PRSA-DC.", tr.Nights, tr.Required)
	}
	return tr
}

func autonomicNarrative(a AutonomicSummary) (headline, whatItMeans, whatToTry string) {
	switch a.Pattern {
	case "calibrating":
		headline = "Recovery baseline is still calibrating"
		whatItMeans = "There are not yet enough same-sensor HRV readings to compare your recent 7-day average with a stable 60-day baseline. We leave the comparison blank rather than guessing."
		whatToTry = "Keep wearing your band consistently, especially overnight, for at least 4–6 weeks so a personal HRV baseline can form."
	case "adapted":
		headline = "HRV is steady and within your normal range"
		whatItMeans = fmt.Sprintf("Your 7-day average lnRMSSD is %.2f against a personal baseline of %.2f; the smallest worthwhile change is ±%.2f. That suggests your nervous system is tolerating current training and life stress.", ptrVal(a.LnRMSSD7d), ptrVal(a.Baseline60d), ptrVal(a.SWC))
		if a.RHR7 != nil && a.RHRBaseline60d != nil {
			whatItMeans += fmt.Sprintf(" Resting heart rate (%.1f bpm) is close to your %.1f bpm baseline.", *a.RHR7, *a.RHRBaseline60d)
		}
		whatToTry = "Keep your current routine steady and protect your usual sleep and wind-down time."
	case "overload_watch":
		headline = "HRV is outside your usual band — watch recovery load"
		whatItMeans = fmt.Sprintf("Your 7-day lnRMSSD is %.2f versus a baseline of %.2f (smallest worthwhile change ±%.2f).", ptrVal(a.LnRMSSD7d), ptrVal(a.Baseline60d), ptrVal(a.SWC))
		if a.CV7 != nil {
			whatItMeans += fmt.Sprintf(" Day-to-day variability (CV7 %.1f%%) is worth watching.", *a.CV7)
		}
		whatItMeans += " This is a pattern to watch, not a diagnosis."
		whatToTry = "Add one easier day or an extra hour of sleep over the next few days, and see whether the 7-day average settles back inside your normal band."
	case "maladaptation_watch":
		headline = "HRV is below baseline while resting heart rate is up"
		whatItMeans = fmt.Sprintf("Your 7-day lnRMSSD is %.2f, below your %.2f baseline minus the smallest worthwhile change (±%.2f), and resting heart rate is elevated.", ptrVal(a.LnRMSSD7d), ptrVal(a.Baseline60d), ptrVal(a.SWC))
		if a.RHR7 != nil && a.RHRBaseline60d != nil {
			whatItMeans += fmt.Sprintf(" Resting HR is %.1f bpm versus %.1f bpm baseline.", *a.RHR7, *a.RHRBaseline60d)
		}
		whatItMeans += " This combination can reflect accumulated strain or poor recovery; it does not identify an illness by itself."
		whatToTry = "Consider 2–3 lighter training days, prioritize sleep, and re-check the 7-day trend. Seek medical advice if you also feel unwell or have symptoms."
	}
	if a.DipPct.Available {
		if a.DipPct.Dipper {
			whatItMeans += " Native nocturnal dipping is in the normal dipper range."
		} else {
			whatItMeans += " Native nocturnal dipping is currently in the non-dipper range."
		}
	}
	if strings.TrimSpace(whatItMeans) == "" {
		whatItMeans = "Not enough same-sensor recovery data yet to compare with your baseline."
	}
	return
}

func ptrVal(v *float64) float64 {
	if v == nil {
		return 0
	}
	return *v
}
