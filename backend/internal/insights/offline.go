package insights

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"openstrap-local/internal/model"
)

// PromptBundle is the zero-BYOK copy/paste package returned by /ai/dossier.
type PromptBundle struct {
	Dossier        Dossier        `json:"dossier"`
	PromptMarkdown string         `json:"promptMarkdown"`
	SummaryStats   map[string]any `json:"summaryStats"`
}

// BuildPromptBundle builds a privacy-safe ready-to-paste Markdown prompt and
// JSON dossier. It works without any AI provider configured.
func BuildPromptBundle(res *DeterministicResult, days []model.DayPoint, preset, question string) PromptBundle {
	if res == nil {
		res = Compute(Input{Days: days, WindowDays: len(days)})
	}
	preset = strings.ToLower(strings.TrimSpace(preset))
	if preset == "" || !IsValidPreset(preset) {
		preset = "executive"
	}
	title := presetTitles[preset]
	if title == "" {
		title = presetTitles["executive"]
	}
	dossier := BuildDossier(res, days)
	from, to := "", ""
	if len(days) > 0 {
		from = days[0].Date
		to = days[len(days)-1].Date
	}
	stats := map[string]any{
		"preset":           preset,
		"title":            title,
		"windowDays":       res.WindowDays,
		"totalDays":        len(days),
		"days":             len(days),
		"from":             from,
		"to":               to,
		"regimeCount":      len(dossier.Regimes),
		"regimes":          len(dossier.Regimes),
		"seamCount":        len(dossier.AllSeams),
		"seams":            len(dossier.AllSeams),
		"anomalyCount":     len(res.Anomalies),
		"anomalies":        len(res.Anomalies),
		"correlationCount": len(res.Correlations),
		"correlations":     len(res.Correlations),
		"sessionCount":     len(res.sessions),
		"sessions":         len(res.sessions),
		"annotationCount":  len(dossier.Annotations),
		"annotations":      len(dossier.Annotations),
		"monthCount":       len(dossier.MonthlyCohorts),
		"weekCount":        len(dossier.WeeklyCohorts),
		"autonomicPattern": res.Autonomic.Pattern,
	}
	promptDossier := dossier
	if acwr, ok := promptDossier.ACWR.(ACWR); ok && len(acwr.Series) > 28 {
		acwr.Series = acwr.Series[len(acwr.Series)-28:]
		promptDossier.ACWR = acwr
	} else if acwr, ok := promptDossier.ACWR.(*ACWR); ok && acwr != nil && len(acwr.Series) > 28 {
		cp := *acwr
		cp.Series = cp.Series[len(cp.Series)-28:]
		promptDossier.ACWR = cp
	}
	dossierJSON, _ := json.Marshal(promptDossier)

	var b strings.Builder
	b.WriteString("# OpenStrap Local — " + title + "\n\n")
	b.WriteString(fmt.Sprintf("Window: %d days", res.WindowDays))
	if from != "" && to != "" {
		b.WriteString(fmt.Sprintf(" (data spans %s to %s)", from, to))
	}
	b.WriteString("\n\n")
	b.WriteString("You are a careful personal-health data analyst. Use ONLY the numbers, dates and provenance in the JSON dossier below. ")
	b.WriteString("Never invent, interpolate or estimate missing values; say \"missing\" when a value is null. ")
	b.WriteString("Never diagnose, prescribe medication, or claim clinical certainty. Distinguish native band data from imported whoop_export history and call out provenance seams. ")
	b.WriteString("Write for a normal person: explain what the numbers mean and give practical, non-clinical suggestions.\n\n")
	if preset == "custom" {
		b.WriteString("## Question\n\n")
		q := strings.TrimSpace(question)
		if q == "" {
			q = "(No specific question supplied.)"
		}
		b.WriteString(q + "\n\n")
	} else {
		b.WriteString("## Task\n\n")
		b.WriteString(presetPrompts[preset] + "\n\n")
		if strings.TrimSpace(question) != "" {
			b.WriteString("## Additional question\n\n" + strings.TrimSpace(question) + "\n\n")
		}
	}
	b.WriteString("## Quick summary\n\n")
	b.WriteString("| Item | Value |\n|---|---|\n")
	keys := []string{"windowDays", "totalDays", "from", "to", "regimeCount", "seamCount", "anomalyCount", "correlationCount", "sessionCount", "annotationCount", "autonomicPattern"}
	for _, k := range keys {
		b.WriteString(fmt.Sprintf("| %s | %v |\n", k, stats[k]))
	}
	b.WriteString("\n## DETERMINISTIC DOSSIER (the only allowed source of facts)\n\n```json\n")
	b.WriteString(string(dossierJSON))
	b.WriteString("\n```\n")
	return PromptBundle{Dossier: dossier, PromptMarkdown: b.String(), SummaryStats: stats}
}

// GenerateOfflineReport produces a deterministic Markdown narrative report with
// zero network calls and saves it to ai_reports just like a BYOK report.
func (s *AIService) GenerateOfflineReport(ctx context.Context, preset string, windowDays int, question string, res *DeterministicResult, days []model.DayPoint) (*model.AIReport, error) {
	start := time.Now()
	preset = strings.ToLower(strings.TrimSpace(preset))
	if _, ok := presetTitles[preset]; !ok {
		return nil, fmt.Errorf("unknown preset %q", preset)
	}
	if preset == "custom" && strings.TrimSpace(question) == "" {
		return nil, fmt.Errorf("custom preset requires a question")
	}
	windowDays = clampWindowDays(windowDays)
	if res == nil {
		res = Compute(Input{Days: days, WindowDays: windowDays})
	}
	if res.WindowDays != windowDays {
		copied := *res
		copied.WindowDays = windowDays
		res = &copied
	}
	dossier := BuildDossier(res, days)
	markdown := buildOfflineMarkdown(preset, question, res, dossier, days)
	latency := time.Since(start).Milliseconds()
	report := &model.AIReport{
		ID:          newAIID(),
		Preset:      preset,
		Provider:    "offline",
		Model:       "deterministic-v2",
		WindowDays:  windowDays,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		Title:       presetTitles[preset],
		Markdown:    strings.TrimSpace(markdown),
		Summary:     firstParagraph(markdown),
		Tokens:      0,
		LatencyMs:   latency,
		Question:    strings.TrimSpace(question),
		SnapshotID:  s.store.LatestSnapshotID(ctx),
	}
	if err := s.store.SaveAIReport(ctx, *report); err != nil {
		return report, err
	}
	return report, nil
}

// BuildOfflineMarkdown exposes the deterministic narrative synthesizer for
// tests and callers that do not want to persist a report.
func BuildOfflineMarkdown(preset, question string, res *DeterministicResult, days []model.DayPoint) string {
	if res == nil {
		res = Compute(Input{Days: days, WindowDays: len(days)})
	}
	dossier := BuildDossier(res, days)
	return buildOfflineMarkdown(strings.ToLower(strings.TrimSpace(preset)), question, res, dossier, days)
}

func buildOfflineMarkdown(preset, question string, res *DeterministicResult, dossier Dossier, days []model.DayPoint) string {
	var b strings.Builder
	title := presetTitles[preset]
	if title == "" {
		title = presetTitles["executive"]
	}
	b.WriteString("# " + title + "\n\n")
	if len(days) > 0 {
		b.WriteString(fmt.Sprintf("_Window: %d days (%s to %s) · generated %s · deterministic offline report_\n\n",
			res.WindowDays, days[0].Date, days[len(days)-1].Date, res.GeneratedAt))
	} else {
		b.WriteString(fmt.Sprintf("_Window: %d days · generated %s · deterministic offline report_\n\n",
			res.WindowDays, res.GeneratedAt))
	}
	if preset == "custom" && strings.TrimSpace(question) != "" {
		b.WriteString("**Your question:** " + strings.TrimSpace(question) + "\n\n")
	}

	// 1. The Bottom Line
	b.WriteString("## The Bottom Line\n\n")
	b.WriteString(bottomLine(res, dossier, preset, question) + "\n\n")

	// 2. What It Means For You
	b.WriteString("## What It Means For You\n\n")
	b.WriteString("**Recovery and HRV.** " + autonomicParagraph(res.Autonomic) + "\n\n")
	b.WriteString("**Sleep and body clock.** " + sleepParagraph(res.SleepArchitecture) + "\n\n")
	b.WriteString("**Training load and monotony.** " + loadParagraph(res.LoadAnalysis) + "\n\n")
	b.WriteString("**Early-warning and allostatic load.** " + allostaticParagraph(res, dossier) + "\n\n")

	// 3. Multi-Month Trajectory & Regimes
	b.WriteString("## Multi-Month Trajectory & Regimes\n\n")
	b.WriteString(trajectoryParagraph(res, dossier, days) + "\n\n")

	// 4. Practical Next Steps
	b.WriteString("## Practical Next Steps (Next 2–4 Weeks)\n\n")
	steps := practicalSteps(res, dossier, preset, days)
	for i, s := range steps {
		b.WriteString(fmt.Sprintf("%d. %s\n", i+1, s))
	}
	b.WriteString("\n")

	// 5. Honest Data & Sensor Notes
	b.WriteString("## Honest Data & Sensor Notes\n\n")
	b.WriteString(dataNotes(res, dossier) + "\n")
	return b.String()
}

func bottomLine(res *DeterministicResult, dossier Dossier, preset, question string) string {
	var parts []string
	if len(res.Longitudinal.Regimes) == 0 {
		parts = append(parts, "There is not enough data in this window to describe a longitudinal pattern yet.")
	} else {
		parts = append(parts, fmt.Sprintf("This report covers %d days of your own data across %d provenance regime(s).", res.WindowDays, len(res.Longitudinal.Regimes)))
		// Theil-Sen improvements / attention.
		var improved, attention []string
		for _, sl := range res.Longitudinal.Slopes {
			if sl.SlopePerMonth == nil {
				continue
			}
			goodUp := sl.Metric == "readiness" || sl.Metric == "rmssd" || sl.Metric == "tst_min"
			goodDown := sl.Metric == "rhr"
			if sl.Meaningful && ((goodUp && *sl.SlopePerMonth > 0) || (goodDown && *sl.SlopePerMonth < 0)) {
				improved = append(improved, sl.Metric)
			} else if sl.Meaningful && ((goodUp && *sl.SlopePerMonth < 0) || (goodDown && *sl.SlopePerMonth > 0)) {
				attention = append(attention, sl.Metric)
			}
		}
		if len(improved) > 0 {
			parts = append(parts, "Improving trends: "+strings.Join(improved, ", ")+".")
		}
		if res.Autonomic.Pattern == "maladaptation_watch" || res.Autonomic.Pattern == "overload_watch" {
			attention = append(attention, "HRV recovery pattern")
		}
		if res.LoadAnalysis.MonotonyFlagged {
			attention = append(attention, "training monotony")
		}
		if res.SleepArchitecture.SocialJetlagMin != nil && *res.SleepArchitecture.SocialJetlagMin >= 60 {
			attention = append(attention, "social jetlag")
		}
		if len(attention) > 0 {
			parts = append(parts, "Needs attention: "+strings.Join(uniqueStrings(attention), ", ")+".")
		} else {
			parts = append(parts, "No major recovery red flags stand out; keep the routine steady.")
		}
	}
	switch preset {
	case "sleep_circadian":
		parts = append(parts, "Focus for this review: sleep regularity and your body clock.")
	case "training_load":
		parts = append(parts, "Focus for this review: training-load balance and periodization.")
	case "seasonality_drift":
		if res.Longitudinal.Seasonality.Available {
			parts = append(parts, "Focus for this review: long-term trends and annual seasonality.")
		} else {
			parts = append(parts, "Focus for this review: long-term trends; seasonal decomposition is still calibrating.")
		}
	case "experiment_review":
		if len(dossier.Annotations) > 0 {
			parts = append(parts, fmt.Sprintf("Focus for this review: %d annotation(s)/N-of-1 experiment(s).", len(dossier.Annotations)))
		} else {
			parts = append(parts, "Focus for this review: annotations and N-of-1 experiments (none recorded yet).")
		}
	case "quarterly_review":
		parts = append(parts, "Focus for this review: 90-day and multi-month trajectory.")
	case "custom":
		if strings.TrimSpace(question) != "" {
			parts = append(parts, "Your question was: "+strings.TrimSpace(question))
		}
	}
	if len(parts) > 3 {
		parts = parts[:3]
	}
	return strings.Join(parts, " ")
}

func uniqueStrings(in []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func autonomicParagraph(a AutonomicSummary) string {
	if a.Pattern == "" || a.Pattern == "calibrating" {
		return a.WhatItMeans
	}
	s := fmt.Sprintf("%s %s", a.Headline+" —", a.WhatItMeans)
	if a.LnRMSSD7d != nil && a.Baseline60d != nil {
		s += fmt.Sprintf(" Pattern state: %s.", a.Pattern)
	}
	if a.DipPct.Available {
		s += " " + a.DipPct.Note
	} else {
		s += " " + a.DipPct.Note
	}
	return s
}

func sleepParagraph(sa SleepArchitecture) string {
	s := sa.Headline + " — " + sa.WhatItMeans
	if sa.StageCaveat != "" {
		s += " " + sa.StageCaveat
	}
	return s
}

func loadParagraph(la LoadAnalysis) string {
	s := la.Headline + " — " + la.WhatItMeans
	if !la.ZonePolarization.Available {
		s += " " + la.ZonePolarization.Note
	}
	if !la.HRR.Available {
		s += " " + la.HRR.Note
	}
	if !la.VO2Max.Available {
		s += " " + la.VO2Max.Note
	}
	return s
}

func allostaticParagraph(res *DeterministicResult, dossier Dossier) string {
	al := res.AllostaticLoad
	s := al.WhatItMeans
	if al.Score != nil {
		s = fmt.Sprintf("Allostatic load proxy is %.0f/100 (%s). %s", *al.Score, al.Status, al.WhatItMeans)
		if al.Percentile90d != nil {
			s += fmt.Sprintf(" That sits around the %.0fth percentile of your 90-day history.", *al.Percentile90d)
		}
	}
	if len(res.Anomalies) > 0 {
		a := res.Anomalies[0]
		s += fmt.Sprintf(" The most recent flagged multi-signal day was %s (%s", a.Date, a.Severity)
		if a.Sustained {
			s += fmt.Sprintf(", sustained for %d day(s)", a.PersistedDays)
		}
		s += "): " + a.Summary + "."
	} else {
		s += " No multi-signal anomaly day was flagged in this window."
	}
	return s
}

func trajectoryParagraph(res *DeterministicResult, dossier Dossier, days []model.DayPoint) string {
	var parts []string
	pc := res.Longitudinal.PeriodComparison
	if pc.Last30dVsPrior30d.Note != "" {
		parts = append(parts, "30-day comparison: "+pc.Last30dVsPrior30d.Note)
	}
	if pc.Last90dVsPrior90d.Note != "" && pc.Last90dVsPrior90d.CurrentDays > 0 {
		parts = append(parts, "90-day comparison: "+pc.Last90dVsPrior90d.Note)
	}
	if pc.YearOverYear != nil && pc.YearOverYear.Note != "" {
		parts = append(parts, "Year-over-year: "+pc.YearOverYear.Note)
	}
	var slopeParts []string
	for _, sl := range res.Longitudinal.Slopes {
		if sl.SlopePerMonth != nil {
			slopeParts = append(slopeParts, fmt.Sprintf("%s %s", sl.Metric, sl.Interpretation))
		}
	}
	if len(slopeParts) > 0 {
		parts = append(parts, "Long-term slopes: "+strings.Join(slopeParts, "; ")+".")
	}
	if len(res.Longitudinal.Regimes) > 0 {
		var rs []string
		for _, r := range res.Longitudinal.Regimes {
			state := "calibrating"
			if !r.Calibrating {
				state = "calibrated"
			}
			rs = append(rs, fmt.Sprintf("%s/%s/v%d: %d days (%s to %s, %s)", r.Source, r.DeviceFamily, r.AlgoVersion, r.Days, r.From, r.To, state))
		}
		parts = append(parts, "Provenance regimes: "+strings.Join(rs, "; ")+".")
	}
	if len(dossier.AllSeams) > 0 {
		var seams []string
		for _, s := range dossier.AllSeams {
			seams = append(seams, fmt.Sprintf("%s (%s/%s → %s/%s)", s.Date, s.FromSource, s.FromDeviceFamily, s.ToSource, s.ToDeviceFamily))
		}
		parts = append(parts, "Sensor/provenance seam(s) detected: "+strings.Join(seams, ", ")+". Values on either side of a seam are not directly interchangeable, so interpret cross-seam changes cautiously.")
	} else {
		parts = append(parts, "No provenance seam was detected in this window.")
	}
	if len(dossier.MonthlyCohorts) > 0 {
		first := dossier.MonthlyCohorts[0]
		last := dossier.MonthlyCohorts[len(dossier.MonthlyCohorts)-1]
		parts = append(parts, fmt.Sprintf("Monthly cohorts span %s to %s (%d month(s)).", first.Month, last.Month, len(dossier.MonthlyCohorts)))
	}
	if len(dossier.Annotations) > 0 {
		var annParts []string
		for _, ann := range dossier.Annotations {
			imp := EvaluateAnnotationImpact(days, ann)
			annParts = append(annParts, fmt.Sprintf("%s (%s, %s): %s", ann.Title, ann.Date, ann.Category, imp.Verdict))
		}
		parts = append(parts, "Annotations/experiments: "+strings.Join(annParts, "; ")+".")
	}
	if !res.Longitudinal.Seasonality.Available {
		parts = append(parts, res.Longitudinal.Seasonality.Note+".")
	} else {
		parts = append(parts, res.Longitudinal.Seasonality.Note)
	}
	return strings.Join(parts, " ")
}

func practicalSteps(res *DeterministicResult, dossier Dossier, preset string, days []model.DayPoint) []string {
	var steps []string
	if res.Autonomic.Pattern == "maladaptation_watch" || res.Autonomic.Pattern == "overload_watch" {
		steps = append(steps, "Schedule 2–3 easier days this week and aim for an extra 30–60 minutes of sleep; re-check your 7-day HRV average against the same baseline before adding load back.")
	}
	if res.SleepArchitecture.SocialJetlagMin != nil && *res.SleepArchitecture.SocialJetlagMin >= 60 {
		steps = append(steps, fmt.Sprintf("Reduce your %s free-day body-clock shift by moving free-day wake time 20–30 min earlier and getting bright light soon after waking.", fmtHoursMin(*res.SleepArchitecture.SocialJetlagMin)))
	}
	if res.SleepArchitecture.GrossDebt7dMin != nil && *res.SleepArchitecture.GrossDebt7dMin >= 120 {
		steps = append(steps, fmt.Sprintf("Protect an extra 30–45 min of sleep on the next 3–4 nights to start paying down your %s 7-day sleep debt.", fmtHoursMin(*res.SleepArchitecture.GrossDebt7dMin)))
	} else if res.SleepArchitecture.ConsistencyScore != nil && *res.SleepArchitecture.ConsistencyScore < 75 {
		steps = append(steps, "Pick a 30-min target bedtime/wake window and keep it consistent across work and free days.")
	}
	if res.LoadAnalysis.MonotonyFlagged {
		steps = append(steps, fmt.Sprintf("Break up training monotony (currently %.2f, above your personal 75th percentile) with one genuinely easy day or a different intensity instead of similar days back-to-back.", ptrVal(res.LoadAnalysis.Monotony)))
	}
	if res.LoadAnalysis.UncoupledZone == "overreaching" {
		steps = append(steps, "Keep the next 5–7 days lighter so your 7-day load settles back toward your 28-day base.")
	} else if res.LoadAnalysis.UncoupledZone == "undertraining" {
		steps = append(steps, "If you feel recovered, add one or two modest sessions rather than a large jump.")
	}
	if res.Autonomic.Calibrating || len(res.Longitudinal.Regimes) > 0 && anyCalibrating(res.Longitudinal.Regimes) {
		steps = append(steps, "Let your newest sensor regime finish calibrating (28 days) before comparing its values with older WHOOP history; keep wearing it consistently overnight.")
	}
	if res.AllostaticLoad.Status == "elevated" {
		steps = append(steps, "Plan a lighter week and prioritize sleep, hydration and low-stress evenings while the allostatic load proxy is elevated.")
	}
	if len(res.Anomalies) > 0 && res.Anomalies[0].Recent && res.Anomalies[0].Sustained {
		steps = append(steps, "Treat the recent sustained recovery divergence as a reason to reduce intensity for a few days and watch whether the signals return toward baseline.")
	}
	if preset == "experiment_review" && len(dossier.Annotations) > 0 {
		for _, ann := range dossier.Annotations {
			imp := EvaluateAnnotationImpact(days, ann)
			if strings.HasPrefix(imp.Verdict, "Meaningful") {
				steps = append(steps, fmt.Sprintf("For \"%s\": %s — consider whether to keep the change for another 2–4 weeks to confirm it holds.", ann.Title, imp.Verdict))
			} else if strings.HasPrefix(imp.Verdict, "Crosses sensor seam") {
				steps = append(steps, fmt.Sprintf("For \"%s\": wait for a stable same-sensor window before drawing a conclusion.", ann.Title))
			}
		}
	}
	if len(steps) < 3 {
		steps = append(steps, "Keep your sleep and wake times steady for the next 2–4 weeks so the personal baselines stay comparable.")
	}
	if len(steps) < 3 {
		steps = append(steps, "Check in with the deterministic insights weekly and look for patterns that repeat rather than reacting to a single day.")
	}
	if len(steps) < 3 {
		steps = append(steps, "Note any travel, illness or training blocks as annotations so future reports can compare before and after.")
	}
	if len(steps) > 5 {
		steps = steps[:5]
	}
	return steps
}

func anyCalibrating(regimes []RegimeSummary) bool {
	for _, r := range regimes {
		if r.Calibrating {
			return true
		}
	}
	return false
}

func dataNotes(res *DeterministicResult, dossier Dossier) string {
	var lines []string
	lines = append(lines, "- "+res.DataQualityNote)
	if len(dossier.Regimes) > 0 {
		var parts []string
		for _, r := range dossier.Regimes {
			parts = append(parts, fmt.Sprintf("%s/%s/v%d: %d days (%s)", r.Source, r.DeviceFamily, r.AlgoVersion, r.Days, map[bool]string{true: "calibrating, target 28", false: "calibrated"}[r.Calibrating]))
		}
		lines = append(lines, "- Provenance: "+strings.Join(parts, "; ")+".")
	}
	if len(dossier.AllSeams) > 0 {
		lines = append(lines, fmt.Sprintf("- %d provenance seam(s) detected; metrics were compared within the same source/device/algorithm regime where possible.", len(dossier.AllSeams)))
	}
	if res.SleepArchitecture.ConsistencyCoveragePct != nil {
		lines = append(lines, fmt.Sprintf("- Sleep consistency uses %d of the last 28 calendar days (%.0f%% coverage).", res.SleepArchitecture.ConsistencyDays, *res.SleepArchitecture.ConsistencyCoveragePct))
	}
	if res.SleepArchitecture.StageCaveat != "" {
		lines = append(lines, "- "+res.SleepArchitecture.StageCaveat)
	}
	if res.Autonomic.N60 > 0 || res.Autonomic.N90 > 0 {
		lines = append(lines, fmt.Sprintf("- Autonomic baselines used %d values in the 60-day window and %d in the 90-day window, restricted to the same provenance regime.", res.Autonomic.N60, res.Autonomic.N90))
	}
	if !res.Longitudinal.Seasonality.Available {
		lines = append(lines, fmt.Sprintf("- Seasonality: %s (needs %d more day(s)).", res.Longitudinal.Seasonality.Note, res.Longitudinal.Seasonality.DaysNeeded))
	}
	for _, sl := range res.Longitudinal.Slopes {
		if sl.SlopePerMonth == nil {
			lines = append(lines, fmt.Sprintf("- %s trend: %s", sl.Metric, sl.Interpretation))
		}
	}
	if len(res.Anomalies) > 0 {
		lines = append(lines, fmt.Sprintf("- Anomalies use robust median/MAD baselines within the same provenance regime (at least 14 prior days); %d anomaly day(s) flagged in this window.", len(res.Anomalies)))
	}
	lines = append(lines, "- This is a personal trend summary, not medical advice or a diagnosis. Missing measurements are left null rather than replaced with zero.")
	return strings.Join(lines, "\n")
}
