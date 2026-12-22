package api

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"openstrap-local/internal/codec"
	"openstrap-local/internal/insights"
	"openstrap-local/internal/model"
)

var overviewBaselineKeys = []string{"readiness", "rmssd", "rhr", "strain", "tst_min", "efficiency", "resp_rate"}

type bandStatus struct {
	DeviceFamily     string   `json:"deviceFamily"`
	LastSeenTsMs     int64    `json:"lastSeenTsMs"`
	LatestBatteryPct *float64 `json:"latestBatteryPct"`
	OneHzSpanHours   float64  `json:"oneHzSpanHours"`
	OneHzRows        int64    `json:"oneHzRows"`
	RRRows           int64    `json:"rrRows"`
}

type workoutSummary struct {
	Count         int     `json:"count"`
	TotalMin      float64 `json:"totalMin"`
	TotalStrain   float64 `json:"totalStrain"`
	TotalCalories float64 `json:"totalCalories"`
}

type longitudinalBrief struct {
	Headline          string   `json:"headline"`
	WhatItMeans       string   `json:"whatItMeans"`
	WhatToTry         string   `json:"whatToTry"`
	AutonomicState    string   `json:"autonomicState"`
	AutonomicPattern  string   `json:"autonomicPattern"`
	Autonomic         string   `json:"autonomic"`
	SRI               *float64 `json:"sri"`
	SocialJetlagMin   *float64 `json:"socialJetlagMin"`
	SJL               *float64 `json:"sjl"`
	LoadRatio         *float64 `json:"loadRatio"`
	Load              *float64 `json:"load"`
	Monotony          *float64 `json:"monotony"`
	RegimeStatus      string   `json:"regimeStatus"`
	RegimeCalibration string   `json:"regimeCalibration"`
	Calibrating       bool     `json:"calibrating"`
	Summary90d        string   `json:"summary90d"`
}

type overviewResponse struct {
	HasData           bool                   `json:"hasData"`
	LatestDay         *model.DaySummary      `json:"latestDay"`
	Baselines28d      map[string]*float64    `json:"baselines28d"`
	Deltas            map[string]*float64    `json:"deltas"`
	RecentDays        []model.DaySummary     `json:"recentDays"`
	TopInsights       []insights.InsightCard `json:"topInsights"`
	BandStatus        bandStatus             `json:"bandStatus"`
	WorkoutSummary30d workoutSummary         `json:"workoutSummary30d"`
	LatestUploadDiff  *model.UploadRun       `json:"latestUploadDiff"`
	LongitudinalBrief longitudinalBrief      `json:"longitudinalBrief"`
}

func (s *Server) handleOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	resp := overviewResponse{
		Baselines28d: map[string]*float64{}, Deltas: map[string]*float64{},
		RecentDays: []model.DaySummary{}, TopInsights: []insights.InsightCard{},
		LongitudinalBrief: longitudinalBrief{
			Headline: "No data yet", WhatItMeans: "Upload a snapshot to build your longitudinal brief.",
			WhatToTry: "Import your WHOOP export or sync your band.", RegimeStatus: "no_data", RegimeCalibration: "no_data",
		},
	}
	if up, err := s.Store.LatestUploadWithDiff(ctx); err == nil {
		resp.LatestUploadDiff = up
	}
	for _, k := range overviewBaselineKeys {
		resp.Baselines28d[k] = nil
		resp.Deltas[k] = nil
	}
	onehz, rr, minTs, maxTs, _, _ := s.Engine.Counts(ctx)
	resp.BandStatus.OneHzRows = onehz
	resp.BandStatus.RRRows = rr
	if maxTs > minTs {
		resp.BandStatus.OneHzSpanHours = float64(maxTs-minTs) / 3600000
	}
	resp.BandStatus.LastSeenTsMs = maxTs
	if pct, ts := s.Store.LatestBattery(ctx); pct != nil {
		resp.BandStatus.LatestBatteryPct = pct
		if ts > resp.BandStatus.LastSeenTsMs {
			resp.BandStatus.LastSeenTsMs = ts
		}
	}
	if len(days) == 0 {
		writeJSON(w, http.StatusOK, resp)
		return
	}
	resp.HasData = true
	latest := days[len(days)-1]
	ls := latest.ToSummary()
	resp.LatestDay = &ls
	for _, k := range overviewBaselineKeys {
		b := baselineAt(days, len(days)-1, k, 28)
		resp.Baselines28d[k] = b
		if v := latest.Get(k); v != nil && b != nil {
			d := *v - *b
			resp.Deltas[k] = &d
		}
	}
	start := len(days) - 30
	if start < 0 {
		start = 0
	}
	for _, d := range days[start:] {
		resp.RecentDays = append(resp.RecentDays, d.ToSummary())
	}
	resp.BandStatus.DeviceFamily = latest.DeviceFamily
	if resp.BandStatus.DeviceFamily == "" {
		for i := len(days) - 1; i >= 0; i-- {
			if days[i].DeviceFamily != "" {
				resp.BandStatus.DeviceFamily = days[i].DeviceFamily
				break
			}
		}
	}
	// Top insights.
	sessions, _ := s.Store.AllSessions(ctx)
	annotations, _ := s.Store.ListAnnotations(ctx, "", "", "")
	tel, _ := s.Engine.Telemetry(ctx)
	det := insights.Compute(insights.Input{
		Days: days, Sessions: sessions, Annotations: annotations, Telemetry: tel,
		BandEvents: s.Store.CountBandEvents(ctx), TZOffsetMin: s.Store.TZOffsetMinutes(ctx),
		WindowDays: 90, Now: time.Now().UTC(),
	})
	if len(det.Cards) > 4 {
		resp.TopInsights = det.Cards[:4]
	} else {
		resp.TopInsights = det.Cards
	}
	resp.LongitudinalBrief = buildLongitudinalBrief(det)
	// Last 30 days of workouts.
	from := shiftDay(latest.Date, -29)
	recent, _, err := s.Store.Sessions(ctx, from, latest.Date, "", s.Store.TZOffsetMinutes(ctx))
	if err == nil {
		resp.WorkoutSummary30d.Count = len(recent)
		for _, x := range recent {
			if x.DurationMin != nil {
				resp.WorkoutSummary30d.TotalMin += *x.DurationMin
			}
			if x.Strain != nil {
				resp.WorkoutSummary30d.TotalStrain += *x.Strain
			}
			if x.Calories != nil {
				resp.WorkoutSummary30d.TotalCalories += *x.Calories
			}
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

type seamMarker struct {
	Date             string `json:"date"`
	Reason           string `json:"reason"`
	FromSource       string `json:"fromSource"`
	ToSource         string `json:"toSource"`
	FromAlgo         int64  `json:"fromAlgo"`
	ToAlgo           int64  `json:"toAlgo"`
	FromDeviceFamily string `json:"fromDeviceFamily,omitempty"`
	ToDeviceFamily   string `json:"toDeviceFamily,omitempty"`
}

type metricSummary struct {
	Count       int      `json:"count"`
	Mean        *float64 `json:"mean"`
	Min         *float64 `json:"min"`
	Max         *float64 `json:"max"`
	P10         *float64 `json:"p10"`
	P50         *float64 `json:"p50"`
	P90         *float64 `json:"p90"`
	Latest      *float64 `json:"latest"`
	Baseline28d *float64 `json:"baseline28d"`
}

type trendComparison struct {
	Mode        string              `json:"mode"`
	Available   bool                `json:"available"`
	CurrentFrom string              `json:"currentFrom"`
	CurrentTo   string              `json:"currentTo"`
	PriorFrom   string              `json:"priorFrom"`
	PriorTo     string              `json:"priorTo"`
	CurrentDays int                 `json:"currentDays"`
	PriorDays   int                 `json:"priorDays"`
	Deltas      map[string]*float64 `json:"deltas"`
	PctDeltas   map[string]*float64 `json:"pctDeltas"`
	Note        string              `json:"note"`
}

type trendsResponse struct {
	From            string                    `json:"from"`
	To              string                    `json:"to"`
	Bucket          string                    `json:"bucket"`
	Days            []model.DaySummary        `json:"days"`
	Seams           []seamMarker              `json:"seams"`
	Summary         map[string]*metricSummary `json:"summary"`
	Baseline28d     map[string]*float64       `json:"baseline28d"`
	RegimeSummaries []insights.RegimeSummary  `json:"regimeSummaries"`
	Slopes          []insights.SlopeResult    `json:"slopes"`
	Comparison      *trendComparison          `json:"comparison"`
}

func detectSeams(days, view []model.DayPoint) []seamMarker {
	out := make([]seamMarker, 0)
	makeSeam := func(prev, cur model.DayPoint) seamMarker {
		reason := "provenance_change"
		sourceChanged := prev.Source != cur.Source
		algoChanged := prev.AlgoVersion != cur.AlgoVersion
		deviceChanged := prev.DeviceFamily != cur.DeviceFamily
		switch {
		case sourceChanged && algoChanged:
			reason = "source_and_algo_change"
		case sourceChanged:
			reason = "source_change"
		case algoChanged:
			reason = "algo_change"
		case deviceChanged:
			reason = "device_family_change"
		}
		return seamMarker{
			Date: cur.Date, Reason: reason, FromSource: prev.Source, ToSource: cur.Source,
			FromAlgo: prev.AlgoVersion, ToAlgo: cur.AlgoVersion,
			FromDeviceFamily: prev.DeviceFamily, ToDeviceFamily: cur.DeviceFamily,
		}
	}
	for i := range view {
		cur := view[i]
		var prev model.DayPoint
		if i == 0 {
			// Compare the first day in the window with the immediately
			// preceding stored day so a seam at "from" is not hidden.
			idx := -1
			for j := range days {
				if days[j].Date == cur.Date {
					idx = j
					break
				}
			}
			if idx <= 0 {
				continue
			}
			prev = days[idx-1]
		} else {
			prev = view[i-1]
		}
		if prev.Source == cur.Source && prev.AlgoVersion == cur.AlgoVersion && prev.DeviceFamily == cur.DeviceFamily {
			continue
		}
		out = append(out, makeSeam(prev, cur))
	}
	return out
}

func (s *Server) handleTrends(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	metrics := model.CanonicalMetrics
	if raw := r.URL.Query().Get("metrics"); strings.TrimSpace(raw) != "" {
		metrics = nil
		for _, m := range strings.Split(raw, ",") {
			m = strings.TrimSpace(m)
			if m == "" {
				continue
			}
			if !model.IsAllowedTrendMetric(m) {
				writeError(w, http.StatusBadRequest, "unknown metric "+m)
				return
			}
			metrics = append(metrics, m)
		}
	}
	bucket := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("bucket")))
	if bucket == "" {
		bucket = "day"
	}
	if bucket != "day" && bucket != "week" && bucket != "month" {
		writeError(w, http.StatusBadRequest, "bucket must be day, week or month")
		return
	}
	compare := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("compare")))
	if compare == "" {
		compare = "prev"
	}
	if compare != "prev" && compare != "yoy" {
		writeError(w, http.StatusBadRequest, "compare must be prev or yoy")
		return
	}
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if len(days) == 0 {
		writeJSON(w, http.StatusOK, trendsResponse{
			Bucket: bucket, Days: []model.DaySummary{}, Seams: []seamMarker{},
			Summary: map[string]*metricSummary{}, Baseline28d: map[string]*float64{},
			RegimeSummaries: []insights.RegimeSummary{}, Slopes: []insights.SlopeResult{},
			Comparison: &trendComparison{Mode: compare, Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{}, Note: "No data yet."},
		})
		return
	}
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	if from == "" {
		from = days[0].Date
	}
	if to == "" {
		to = days[len(days)-1].Date
	}
	var view []model.DayPoint
	for _, d := range days {
		if d.Date >= from && d.Date <= to {
			view = append(view, d)
		}
	}
	resp := trendsResponse{
		From: from, To: to, Bucket: bucket,
		Days: []model.DaySummary{}, Seams: detectSeams(days, view),
		Summary: map[string]*metricSummary{}, Baseline28d: map[string]*float64{},
		RegimeSummaries: insights.ComputeRegimeSummaries(view),
		Slopes:          insights.ComputeSlopes(view),
	}
	if bucket == "day" {
		for _, d := range view {
			resp.Days = append(resp.Days, d.ToSummary())
		}
	} else {
		resp.Days = bucketDaySummaries(view, bucket)
	}
	toIdx := len(days) - 1
	for i := range days {
		if days[i].Date <= to {
			toIdx = i
		}
	}
	for _, m := range metrics {
		var vals []float64
		var latest *float64
		for _, d := range view {
			if v := d.Get(m); v != nil && !d.Skipped && !d.Partial {
				vals = append(vals, *v)
				latest = v
			}
		}
		base := baselineAt(days, toIdx, m, 28)
		ms := &metricSummary{Count: len(vals), Latest: latest, Baseline28d: base}
		resp.Baseline28d[m] = base
		if len(vals) > 0 {
			sorted := append([]float64(nil), vals...)
			sort.Float64s(sorted)
			mean := meanOf(vals)
			mn, mx := sorted[0], sorted[len(sorted)-1]
			ms.Mean, ms.Min, ms.Max = &mean, &mn, &mx
			ms.P10, ms.P50, ms.P90 = percentile(sorted, 0.10), percentile(sorted, 0.50), percentile(sorted, 0.90)
		}
		resp.Summary[m] = ms
	}
	resp.Comparison = buildTrendComparison(days, from, to, metrics, compare)
	writeJSON(w, http.StatusOK, resp)
}

func shiftYear(date string, delta int) string {
	t, err := time.Parse("2006-01-02", date)
	if err != nil {
		return date
	}
	return t.AddDate(delta, 0, 0).Format("2006-01-02")
}

func daysBetweenLocal(a, b string) int {
	ta, errA := time.Parse("2006-01-02", a)
	tb, errB := time.Parse("2006-01-02", b)
	if errA != nil || errB != nil {
		return 0
	}
	return int(tb.Sub(ta).Hours() / 24)
}

func buildTrendComparison(days []model.DayPoint, from, to string, metrics []string, mode string) *trendComparison {
	out := &trendComparison{
		Mode: mode, CurrentFrom: from, CurrentTo: to,
		Deltas: map[string]*float64{}, PctDeltas: map[string]*float64{},
	}
	if mode == "yoy" {
		out.PriorFrom = shiftYear(from, -1)
		out.PriorTo = shiftYear(to, -1)
	} else {
		span := daysBetweenLocal(from, to) + 1
		if span < 1 {
			span = 1
		}
		out.PriorTo = shiftDay(from, -1)
		out.PriorFrom = shiftDay(out.PriorTo, -(span - 1))
	}
	byDate := make(map[string]model.DayPoint, len(days))
	for _, d := range days {
		byDate[d.Date] = d
	}
	meanRange := func(key, start, end string) (*float64, int) {
		var vals []float64
		for d := start; d <= end; d = shiftDay(d, 1) {
			if dp, ok := byDate[d]; ok && !dp.Skipped && !dp.Partial {
				if v := dp.Get(key); v != nil {
					vals = append(vals, *v)
				}
			}
			if d == end {
				break
			}
		}
		if len(vals) == 0 {
			return nil, 0
		}
		return meanOfPtr(vals), len(vals)
	}
	var notes []string
	for _, m := range metrics {
		cm, cn := meanRange(m, out.CurrentFrom, out.CurrentTo)
		pm, pn := meanRange(m, out.PriorFrom, out.PriorTo)
		if m == metrics[0] {
			out.CurrentDays = cn
			out.PriorDays = pn
		}
		if cm == nil || pm == nil {
			continue
		}
		delta := *cm - *pm
		out.Deltas[m] = &delta
		if *pm != 0 {
			pct := delta / math.Abs(*pm) * 100
			out.PctDeltas[m] = &pct
		}
		notes = append(notes, fmt.Sprintf("%s %+.2f", m, delta))
	}
	out.Available = len(out.Deltas) > 0
	if out.Available {
		out.Note = fmt.Sprintf("Current window versus prior %s period: %s.", mode, strings.Join(notes, ", "))
	} else {
		out.Note = "No overlapping data in the comparison period."
	}
	return out
}

func bucketDaySummaries(view []model.DayPoint, bucket string) []model.DaySummary {
	type acc struct {
		key  string
		vals map[string][]float64
		days int
	}
	groups := map[string]*acc{}
	var keys []string
	for _, d := range view {
		t, err := time.Parse("2006-01-02", d.Date)
		if err != nil {
			continue
		}
		key := d.Date[:7]
		if bucket == "week" {
			wd := int(t.Weekday())
			if wd == 0 {
				wd = 7
			}
			key = t.AddDate(0, 0, -(wd - 1)).Format("2006-01-02")
		}
		a := groups[key]
		if a == nil {
			a = &acc{key: key, vals: map[string][]float64{}}
			groups[key] = a
			keys = append(keys, key)
		}
		a.days++
		for _, m := range model.CanonicalMetrics {
			if v := d.Get(m); v != nil && !d.Skipped && !d.Partial {
				a.vals[m] = append(a.vals[m], *v)
			}
		}
	}
	sort.Strings(keys)
	out := make([]model.DaySummary, 0, len(keys))
	for _, k := range keys {
		a := groups[k]
		ds := model.DaySummary{
			Date: k, Source: "aggregated", Finalized: true,
			Metrics: model.DayMetrics{
				Readiness: meanOfPtr(a.vals["readiness"]), RMSSD: meanOfPtr(a.vals["rmssd"]),
				RHR: meanOfPtr(a.vals["rhr"]), Strain: meanOfPtr(a.vals["strain"]),
				TSTMin: meanOfPtr(a.vals["tst_min"]), Efficiency: meanOfPtr(a.vals["efficiency"]),
				RespRate: meanOfPtr(a.vals["resp_rate"]), SpO2: meanOfPtr(a.vals["spo2"]),
				CaloriesTotal: meanOfPtr(a.vals["calories_total"]),
			},
		}
		out = append(out, ds)
	}
	return out
}

type scatterPoint struct {
	Date  string  `json:"date"`
	YDate string  `json:"yDate"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
}

type scatterResponse struct {
	X             string         `json:"x"`
	Y             string         `json:"y"`
	Lag           int            `json:"lag"`
	Points        []scatterPoint `json:"points"`
	N             int            `json:"n"`
	NEff          *float64       `json:"nEff"`
	SpearmanR     *float64       `json:"spearmanR"`
	PearsonR      *float64       `json:"pearsonR"`
	PValue        *float64       `json:"pValue"`
	Slope         *float64       `json:"slope"`
	Intercept     *float64       `json:"intercept"`
	PlainMeaning  string         `json:"plainMeaning"`
	RegimeWarning string         `json:"regimeWarning"`
}

func (s *Server) handleTrendsScatter(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := r.URL.Query()
	x := strings.TrimSpace(q.Get("x"))
	y := strings.TrimSpace(q.Get("y"))
	if x == "" || y == "" {
		writeError(w, http.StatusBadRequest, "x and y metrics are required")
		return
	}
	if !model.IsAllowedTrendMetric(x) {
		writeError(w, http.StatusBadRequest, "unknown metric "+x)
		return
	}
	if !model.IsAllowedTrendMetric(y) {
		writeError(w, http.StatusBadRequest, "unknown metric "+y)
		return
	}
	lag := 0
	if raw := strings.TrimSpace(q.Get("lag")); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v < -14 || v > 14 {
			writeError(w, http.StatusBadRequest, "lag must be an integer between -14 and 14")
			return
		}
		lag = v
	}
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	from := q.Get("from")
	to := q.Get("to")
	if len(days) > 0 {
		if from == "" {
			from = days[0].Date
		}
		if to == "" {
			to = days[len(days)-1].Date
		}
	}
	regime := strings.TrimSpace(q.Get("regime"))
	if regime == "" {
		regime = "all"
	}
	matchesRegime := func(d model.DayPoint) bool {
		if regime == "all" {
			return true
		}
		if d.Source == regime || d.DeviceFamily == regime {
			return true
		}
		return d.Source+"/"+d.DeviceFamily == regime
	}
	filtered := make(map[string]model.DayPoint, len(days))
	for _, d := range days {
		if d.Date >= from && d.Date <= to && matchesRegime(d) {
			filtered[d.Date] = d
		}
	}
	resp := scatterResponse{
		X: x, Y: y, Lag: lag, Points: []scatterPoint{}, N: 0,
		PlainMeaning: "Not enough paired days for a correlation.",
	}
	var xs, ys []float64
	regimes := map[string]bool{}
	for _, d := range days {
		if d.Date < from || d.Date > to || !matchesRegime(d) || d.Skipped || d.Partial {
			continue
		}
		xv := scatterMetricValue(d, x)
		if xv == nil {
			continue
		}
		ydate := shiftDay(d.Date, lag)
		if ydate < from || ydate > to {
			continue
		}
		yd, ok := filtered[ydate]
		if !ok || yd.Skipped || yd.Partial {
			continue
		}
		yv := scatterMetricValue(yd, y)
		if yv == nil {
			continue
		}
		xs = append(xs, *xv)
		ys = append(ys, *yv)
		resp.Points = append(resp.Points, scatterPoint{Date: d.Date, YDate: ydate, X: *xv, Y: *yv})
		regimes[d.Source+"/"+d.DeviceFamily+"/"+strconv.FormatInt(d.AlgoVersion, 10)] = true
	}
	resp.N = len(xs)
	if regime == "all" && len(regimes) > 1 {
		resp.RegimeWarning = "Mixed provenance regimes (source/device/algorithm) are combined; interpret this correlation cautiously."
	}
	if len(xs) >= 2 {
		if r, ok := pearsonAPI(xs, ys); ok {
			resp.PearsonR = &r
			if rho, okS := spearmanAPI(xs, ys); okS {
				resp.SpearmanR = &rho
			} else {
				resp.SpearmanR = &r
			}
			nEff := effectiveSampleSizeAPI(xs, ys)
			resp.NEff = &nEff
			p := twoSidedPAPI(r, nEff)
			resp.PValue = &p
			var mx, my float64
			for i := range xs {
				mx += xs[i]
				my += ys[i]
			}
			mx /= float64(len(xs))
			my /= float64(len(ys))
			var cov, vx float64
			for i := range xs {
				cov += (xs[i] - mx) * (ys[i] - my)
				vx += (xs[i] - mx) * (xs[i] - mx)
			}
			if vx > 0 {
				slope := cov / vx
				intercept := my - slope*mx
				resp.Slope = &slope
				resp.Intercept = &intercept
			}
			dir := "higher"
			if r < 0 {
				dir = "lower"
			}
			strength := describeStrengthAPI(math.Abs(r))
			resp.PlainMeaning = fmt.Sprintf("On days when %s is higher, %s %s tends to be %s (%s %s correlation, n=%d).", x, y, lagTextAPI(lag), dir, strength, map[bool]string{true: "positive", false: "negative"}[r >= 0], len(xs))
			if p > 0.05 || len(xs) < 30 {
				resp.PlainMeaning += " With this sample size it could still be day-to-day noise."
			}
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func lagTextAPI(lag int) string {
	switch {
	case lag == 0:
		return "on the same day"
	case lag > 0:
		return fmt.Sprintf("%d day(s) later", lag)
	default:
		return fmt.Sprintf("%d day(s) earlier", -lag)
	}
}

func describeStrengthAPI(a float64) string {
	switch {
	case a < 0.2:
		return "negligible"
	case a < 0.4:
		return "weak"
	case a < 0.6:
		return "moderate"
	case a < 0.8:
		return "strong"
	default:
		return "very strong"
	}
}

func scatterMetricValue(d model.DayPoint, key string) *float64 {
	if d.Metrics == nil {
		return nil
	}
	if key == "ln_rmssd" {
		if v := d.Metrics["ln_rmssd"]; v != nil {
			return v
		}
		if v := d.Metrics["rmssd"]; v != nil && *v > 0 {
			ln := math.Log(*v)
			return &ln
		}
	}
	return d.Metrics[key]
}

func pearsonAPI(xs, ys []float64) (float64, bool) {
	n := len(xs)
	if n < 2 || len(ys) != n {
		return 0, false
	}
	var sx, sy float64
	for i := range xs {
		sx += xs[i]
		sy += ys[i]
	}
	mx, my := sx/float64(n), sy/float64(n)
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
	r := num / math.Sqrt(dx2*dy2)
	return clampAPI(r, -1, 1), true
}

func spearmanAPI(xs, ys []float64) (float64, bool) {
	rank := func(vals []float64) []float64 {
		n := len(vals)
		idx := make([]int, n)
		for i := range idx {
			idx[i] = i
		}
		sort.SliceStable(idx, func(i, j int) bool { return vals[idx[i]] < vals[idx[j]] })
		out := make([]float64, n)
		for i := 0; i < n; {
			j := i
			for j+1 < n && vals[idx[j+1]] == vals[idx[i]] {
				j++
			}
			avg := float64(i+j)/2 + 1
			for k := i; k <= j; k++ {
				out[idx[k]] = avg
			}
			i = j + 1
		}
		return out
	}
	return pearsonAPI(rank(xs), rank(ys))
}

func effectiveSampleSizeAPI(xs, ys []float64) float64 {
	n := len(xs)
	if n < 3 {
		return float64(n)
	}
	ac := func(vals []float64) float64 {
		m := meanOf(vals)
		var num, den float64
		for i := range vals {
			d := vals[i] - m
			den += d * d
			if i > 0 {
				num += (vals[i-1] - m) * d
			}
		}
		if den == 0 {
			return 0
		}
		r := num / den
		if r > 0.99 {
			r = 0.99
		}
		if r < -0.99 {
			r = -0.99
		}
		return r
	}
	rx, ry := ac(xs), ac(ys)
	den := 1 + rx*ry
	if den <= 0.05 {
		return float64(n)
	}
	eff := float64(n) * (1 - rx*ry) / den
	if eff < 2 {
		eff = 2
	}
	if eff > float64(n) {
		eff = float64(n)
	}
	return eff
}

func twoSidedPAPI(r, nEff float64) float64 {
	if nEff <= 2 || r >= 1 || r <= -1 {
		return 0
	}
	df := nEff - 2
	t := math.Abs(r) * math.Sqrt(df/(1-r*r))
	p := math.Erfc(t / math.Sqrt2)
	if p < 0 {
		return 0
	}
	if p > 1 {
		return 1
	}
	return p
}

func clampAPI(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

type adherenceSummary struct {
	Days              int      `json:"days"`
	ExpectedDays      int      `json:"expectedDays"`
	CoveragePct       *float64 `json:"coveragePct"`
	SleepAdherencePct *float64 `json:"sleepAdherencePct"`
	TrainingDays      int      `json:"trainingDays"`
	Note              string   `json:"note"`
}

type cohortsResponse struct {
	Granularity      string                    `json:"granularity"`
	Cohorts          []insights.CohortRow      `json:"cohorts"`
	Regimes          []insights.RegimeSummary  `json:"regimes"`
	PeriodComparison insights.PeriodComparison `json:"periodComparison"`
	Adherence        adherenceSummary          `json:"adherence"`
}

func (s *Server) handleCohorts(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	granularity := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("granularity")))
	if granularity == "" {
		granularity = "month"
	}
	if granularity != "week" && granularity != "month" {
		writeError(w, http.StatusBadRequest, "granularity must be week or month")
		return
	}
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	if len(days) > 0 {
		if from == "" {
			from = days[0].Date
		}
		if to == "" {
			to = days[len(days)-1].Date
		}
	}
	var view []model.DayPoint
	for _, d := range days {
		if d.Date >= from && d.Date <= to {
			view = append(view, d)
		}
	}
	sessions, _ := s.Store.AllSessions(ctx)
	tz := s.Store.TZOffsetMinutes(ctx)
	resp := cohortsResponse{
		Granularity:      granularity,
		Cohorts:          insights.BuildCohorts(days, view, sessions, tz, granularity),
		Regimes:          insights.ComputeRegimeSummaries(view),
		PeriodComparison: insights.ComputePeriodComparison(days, view, tz),
	}
	expected := 0
	if from != "" && to != "" {
		expected = daysBetweenLocal(from, to) + 1
	}
	if expected < 0 {
		expected = 0
	}
	adh := adherenceSummary{Days: len(view), ExpectedDays: expected}
	if expected > 0 {
		pct := float64(len(view)) / float64(expected) * 100
		adh.CoveragePct = &pct
	}
	var sleepOK, sleepTotal int
	for _, d := range view {
		if d.Skipped || d.Partial {
			continue
		}
		if v := d.Get("tst_min"); v != nil {
			sleepTotal++
			if *v >= 480 {
				sleepOK++
			}
		}
	}
	if sleepTotal > 0 {
		pct := float64(sleepOK) / float64(sleepTotal) * 100
		adh.SleepAdherencePct = &pct
	}
	trainDays := map[string]bool{}
	for _, s := range sessions {
		date := time.Unix(s.StartTs+int64(tz)*60, 0).UTC().Format("2006-01-02")
		if date >= from && date <= to {
			trainDays[date] = true
		}
	}
	adh.TrainingDays = len(trainDays)
	adh.Note = fmt.Sprintf("%d of %d expected calendar days have daily rows; %d training day(s).", len(view), expected, adh.TrainingDays)
	resp.Adherence = adh
	writeJSON(w, http.StatusOK, resp)
}

func buildLongitudinalBrief(det *insights.DeterministicResult) longitudinalBrief {
	b := longitudinalBrief{
		Headline:         det.Autonomic.Headline,
		WhatItMeans:      det.Autonomic.WhatItMeans,
		WhatToTry:        det.Autonomic.WhatToTry,
		AutonomicState:   det.Autonomic.Pattern,
		AutonomicPattern: det.Autonomic.Pattern,
		Autonomic:        det.Autonomic.Pattern,
		SRI:              det.SleepArchitecture.IntervalSRI,
		SocialJetlagMin:  det.SleepArchitecture.SocialJetlagMin,
		SJL:              det.SleepArchitecture.SocialJetlagMin,
		LoadRatio:        det.LoadAnalysis.UncoupledRatio,
		Monotony:         det.LoadAnalysis.Monotony,
		RegimeStatus:     "calibrated",
		Calibrating:      det.Autonomic.Calibrating,
	}
	if b.LoadRatio == nil && det.ACWR.Current != nil {
		b.LoadRatio = det.ACWR.Current.Ratio
	}
	b.Load = b.LoadRatio
	if len(det.Longitudinal.Regimes) == 0 {
		b.RegimeStatus = "no_data"
	} else {
		newestIdx := -1
		matureHistorical := false
		for i, rg := range det.Longitudinal.Regimes {
			if newestIdx == -1 ||
				rg.To > det.Longitudinal.Regimes[newestIdx].To ||
				(rg.To == det.Longitudinal.Regimes[newestIdx].To && rg.From > det.Longitudinal.Regimes[newestIdx].From) {
				newestIdx = i
			}
			if rg.Days >= 60 {
				matureHistorical = true
			}
		}
		for _, rg := range det.Longitudinal.Regimes {
			if rg.Calibrating {
				b.RegimeStatus = "calibrating"
				b.Calibrating = true
				break
			}
		}
		// When the newest sensor regime is still calibrating but a mature
		// historical regime exists, lead with the most meaningful ongoing
		// longitudinal insight rather than the calibration placeholder, while
		// keeping the calibration state visible in regimeStatus/regimeCalibration.
		if newestIdx >= 0 && det.Longitudinal.Regimes[newestIdx].Calibrating && matureHistorical {
			if h, m, t, ok := leadingLongitudinalInsight(det); ok {
				b.Headline, b.WhatItMeans, b.WhatToTry = h, m, t
			}
		}
	}
	if b.Headline == "" {
		b.Headline = "Longitudinal summary"
	}
	b.RegimeCalibration = b.RegimeStatus
	var summaryParts []string
	if det.Longitudinal.PeriodComparison.Last90dVsPrior90d.Note != "" {
		summaryParts = append(summaryParts, det.Longitudinal.PeriodComparison.Last90dVsPrior90d.Note)
	}
	for _, sl := range det.Longitudinal.Slopes {
		if sl.SlopePerMonth != nil {
			summaryParts = append(summaryParts, sl.Metric+": "+sl.Interpretation)
		}
	}
	if len(summaryParts) > 0 {
		b.Summary90d = strings.Join(summaryParts, " ")
	} else {
		b.Summary90d = "Not enough days yet for a 90-day trend summary."
	}
	return b
}

func leadingLongitudinalInsight(det *insights.DeterministicResult) (headline, whatItMeans, whatToTry string, ok bool) {
	sa := det.SleepArchitecture
	if sa.SocialJetlagMin != nil && *sa.SocialJetlagMin >= 60 {
		headline = "Your sleep schedule shifts noticeably on free days"
		whatItMeans = "Your free-day sleep schedule drifts later than your work days, which can feel like jet lag at the start of the week. This comes from your longer history while the newest sensor finishes calibrating."
		whatToTry = sa.WhatToTry
		if strings.TrimSpace(whatToTry) == "" {
			whatToTry = "Shift your free-day wake time 20–30 min earlier toward your work-day time and get bright light soon after waking."
		}
		return headline, whatItMeans, whatToTry, true
	}
	if sl := strongestMeaningfulSlope(det.Longitudinal.Slopes); sl != nil && sl.SlopePerMonth != nil {
		name := plainMetricNameAPI(sl.Metric)
		dir := "rising"
		if *sl.SlopePerMonth < 0 {
			dir = "falling"
		}
		headline = fmt.Sprintf("Your 90-day %s trend is %s", name, dir)
		whatItMeans = fmt.Sprintf("Across the last 90 days your %s trend has been %s beyond normal day-to-day noise. This comes from your longer history while the newest sensor finishes calibrating.", name, dir)
		whatToTry = "Keep your routine steady for another two weeks and re-check whether the trend holds."
		return headline, whatItMeans, whatToTry, true
	}
	if metric, delta, found := pickPeriodDelta(det.Longitudinal.PeriodComparison.Last90dVsPrior90d.Deltas); found {
		name := plainMetricNameAPI(metric)
		dir := "up"
		if delta < 0 {
			dir = "down"
		}
		headline = fmt.Sprintf("Your 90-day %s trend is %s", name, dir)
		whatItMeans = fmt.Sprintf("Your last 90 days are %s for %s compared with the prior 90 days. This comes from your longer history while the newest sensor finishes calibrating.", dir, name)
		whatToTry = "Keep tracking for another two weeks and note any routine changes so the trend can be confirmed."
		return headline, whatItMeans, whatToTry, true
	}
	if sa.AvgTstMin != nil && sa.Headline != "" && sa.Headline != "Sleep data is still building" {
		return sa.Headline, sa.WhatItMeans, sa.WhatToTry, true
	}
	if la := det.LoadAnalysis; la.Headline != "" && la.Headline != "Training load is still calibrating" && la.Headline != "No training load data yet" {
		return la.Headline, la.WhatItMeans, la.WhatToTry, true
	}
	return "", "", "", false
}

func strongestMeaningfulSlope(slopes []insights.SlopeResult) *insights.SlopeResult {
	var best *insights.SlopeResult
	bestScore := -1.0
	priority := map[string]int{"rmssd": 0, "tst_min": 1, "readiness": 2, "rhr": 3, "strain": 4}
	for i := range slopes {
		sl := &slopes[i]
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
	return best
}

func pickPeriodDelta(deltas map[string]*float64) (string, float64, bool) {
	for _, m := range []string{"rmssd", "tst_min", "readiness", "rhr", "strain"} {
		if d, ok := deltas[m]; ok && d != nil && *d != 0 {
			return m, *d, true
		}
	}
	return "", 0, false
}

func plainMetricNameAPI(metric string) string {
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
	return strings.ReplaceAll(metric, "_", " ")
}

type seriesArrays struct {
	T []int64 `json:"t"`
	V []any   `json:"v"`
}

type sleepDetail struct {
	Window     any             `json:"window"`
	Accounting any             `json:"accounting"`
	Hypnogram  []hypnogramSpan `json:"hypnogram"`
}

type hypnogramSpan struct {
	Start int64  `json:"start"`
	End   int64  `json:"end"`
	Stage string `json:"stage"`
}

type dayDetail struct {
	Date         string                  `json:"date"`
	AlgoVersion  int64                   `json:"algoVersion"`
	Source       string                  `json:"source"`
	DeviceFamily string                  `json:"deviceFamily"`
	Imported     bool                    `json:"imported"`
	Finalized    bool                    `json:"finalized"`
	Scalars      map[string]any          `json:"scalars"`
	Sleep        sleepDetail             `json:"sleep"`
	Series       map[string]seriesArrays `json:"series"`
	Sessions     []model.SessionRow      `json:"sessions"`
	HasOneHz     bool                    `json:"hasOneHz"`
}

func (s *Server) handleDay(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	date := r.PathValue("date")
	if _, err := time.Parse("2006-01-02", date); err != nil {
		writeError(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
		return
	}
	algo, payloadJSON, _, _, _, finalized, _, imported, _, found, err := s.Store.DayResult(ctx, date)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "no day result for "+date)
		return
	}
	payload := codec.DecodePayloadJSON(payloadJSON)
	out := dayDetail{
		Date: date, AlgoVersion: algo, Imported: imported, Finalized: finalized,
		Scalars: map[string]any{}, Series: map[string]seriesArrays{},
		Sleep: sleepDetail{Hypnogram: []hypnogramSpan{}}, Sessions: []model.SessionRow{},
	}
	// Provenance from the daily row when available.
	days, _ := s.Store.LoadDayPoints(ctx)
	for _, d := range days {
		if d.Date == date {
			out.Source = d.Source
			out.DeviceFamily = d.DeviceFamily
			out.AlgoVersion = d.AlgoVersion
			out.Imported = d.Imported
			out.Finalized = d.Finalized
			if len(out.Scalars) == 0 {
				for k, v := range d.Metrics {
					if v != nil {
						out.Scalars[k] = *v
					} else {
						out.Scalars[k] = nil
					}
				}
			}
			break
		}
	}
	if payload != nil {
		if scalars, ok := payload["scalars"].(map[string]any); ok {
			out.Scalars = scalars
		}
		if sleep, ok := payload["sleep"].(map[string]any); ok {
			out.Sleep.Window = sleep["window"]
			out.Sleep.Accounting = sleep["accounting"]
		}
		if series, ok := payload["series"].(map[string]any); ok {
			for key, raw := range series {
				if key == "hypnogram" {
					out.Sleep.Hypnogram = convertHypnogram(raw)
					continue
				}
				vk := "v"
				if k, ok := codec.SeriesValueKey[key]; ok {
					vk = k
				}
				decoded := codec.DecodeCurve(raw, vk)
				if ts, vals, ok := codec.SeriesToArrays(decoded, vk); ok {
					out.Series[key] = seriesArrays{T: ts, V: vals}
				}
			}
		}
		if raw, ok := payload["activity_curve"]; ok {
			decoded := codec.DecodeCurve(raw, "v")
			if ts, vals, ok := codec.SeriesToArrays(decoded, "v"); ok {
				out.Series["activity_curve"] = seriesArrays{T: ts, V: vals}
			}
		}
	}
	sessions, _, _ := s.Store.Sessions(ctx, date, date, "", s.Store.TZOffsetMinutes(ctx))
	out.Sessions = sessionRows(sessions, s.Store.TZOffsetMinutes(ctx))
	if rr, err := s.Engine.RawRanges(ctx, s.Store); err == nil {
		for _, d := range rr.AvailableDays {
			if d.Date == date {
				out.HasOneHz = true
				break
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func convertHypnogram(raw any) []hypnogramSpan {
	out := []hypnogramSpan{}
	list, ok := raw.([]any)
	if !ok {
		if typed, ok := raw.([]map[string]any); ok {
			list = make([]any, len(typed))
			for i, m := range typed {
				list[i] = m
			}
		} else {
			return out
		}
	}
	for _, e := range list {
		m, ok := e.(map[string]any)
		if !ok {
			continue
		}
		start, _ := intValue(m["start"])
		end, _ := intValue(m["end"])
		stage, _ := m["stage"].(string)
		out = append(out, hypnogramSpan{Start: start * 1000, End: end * 1000, Stage: stage})
	}
	return out
}

func parseSessionZone(raw string) map[string]float64 {
	out := map[string]float64{}
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return out
	}
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return map[string]float64{}
	}
	return out
}

func sessionRows(sessions []model.Session, offsetMin int) []model.SessionRow {
	out := make([]model.SessionRow, 0, len(sessions))
	for _, x := range sessions {
		row := model.SessionRow{
			ID: x.ID, StartTsMs: x.StartTs * 1000,
			Type: x.Type, Status: x.Status, DurationMin: x.DurationMin,
			Strain: x.Strain, Calories: x.Calories, MaxHr: x.MaxHr, AvgHr: x.AvgHr, Source: x.Source,
			Date:    time.Unix(x.StartTs+int64(offsetMin)*60, 0).UTC().Format("2006-01-02"),
			ZoneMin: parseSessionZone(x.ZoneMinJSON), Steps: x.Steps, CadenceSpm: x.CadenceSpm,
			HRRBpm: x.HRR, VO2MaxEstimate: x.VO2MaxEstimate, RPE: x.RPE, DeviceFamily: x.DeviceFamily,
		}
		if x.EndTs != nil {
			v := *x.EndTs * 1000
			row.EndTsMs = &v
		}
		out = append(out, row)
	}
	return out
}

func shiftDay(date string, delta int) string {
	t, err := time.Parse("2006-01-02", date)
	if err != nil {
		return date
	}
	return t.AddDate(0, 0, delta).Format("2006-01-02")
}

func baselineAt(days []model.DayPoint, idx int, key string, window int) *float64 {
	if idx < 0 || idx >= len(days) {
		return nil
	}
	target := days[idx]
	startDate := shiftDay(target.Date, -window)
	endDate := shiftDay(target.Date, -1)
	var vals []float64
	for _, d := range days {
		if d.Date < startDate || d.Date > endDate {
			continue
		}
		if d.Skipped || d.Partial {
			continue
		}
		if d.Source != target.Source || d.DeviceFamily != target.DeviceFamily || d.AlgoVersion != target.AlgoVersion {
			continue
		}
		if v := d.Get(key); v != nil {
			vals = append(vals, *v)
		}
	}
	if len(vals) == 0 && idx == 0 {
		if v := target.Get(key); v != nil {
			return v
		}
	}
	return meanOfPtr(vals)
}

func meanOf(vals []float64) float64 {
	var s float64
	for _, v := range vals {
		s += v
	}
	return s / float64(len(vals))
}

func meanOfPtr(vals []float64) *float64 {
	if len(vals) == 0 {
		return nil
	}
	m := meanOf(vals)
	return &m
}

func percentile(sorted []float64, p float64) *float64 {
	if len(sorted) == 0 {
		return nil
	}
	if len(sorted) == 1 {
		v := sorted[0]
		return &v
	}
	pos := p * float64(len(sorted)-1)
	lo := int(math.Floor(pos))
	hi := int(math.Ceil(pos))
	if lo == hi {
		v := sorted[lo]
		return &v
	}
	v := sorted[lo] + (pos-float64(lo))*(sorted[hi]-sorted[lo])
	return &v
}

func intValue(v any) (int64, bool) {
	switch x := v.(type) {
	case json.Number:
		i, err := x.Int64()
		if err == nil {
			return i, true
		}
		f, err := x.Float64()
		if err == nil {
			return int64(f), true
		}
	case float64:
		return int64(x), true
	case int64:
		return x, true
	case int:
		return int64(x), true
	}
	return 0, false
}
