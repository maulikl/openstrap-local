package api

import (
	"encoding/json"
	"math"
	"net/http"
	"sort"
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

type overviewResponse struct {
	HasData           bool                   `json:"hasData"`
	LatestDay         *model.DaySummary      `json:"latestDay"`
	Baselines28d      map[string]*float64    `json:"baselines28d"`
	Deltas            map[string]*float64    `json:"deltas"`
	RecentDays        []model.DaySummary     `json:"recentDays"`
	TopInsights       []insights.InsightCard `json:"topInsights"`
	BandStatus        bandStatus             `json:"bandStatus"`
	WorkoutSummary30d workoutSummary         `json:"workoutSummary30d"`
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
	tel, _ := s.Engine.Telemetry(ctx)
	det := insights.Compute(insights.Input{
		Days: days, Sessions: sessions, Telemetry: tel,
		BandEvents: s.Store.CountBandEvents(ctx), TZOffsetMin: s.Store.TZOffsetMinutes(ctx),
		WindowDays: 90, Now: time.Now().UTC(),
	})
	if len(det.Cards) > 4 {
		resp.TopInsights = det.Cards[:4]
	} else {
		resp.TopInsights = det.Cards
	}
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
	Date       string `json:"date"`
	Reason     string `json:"reason"`
	FromSource string `json:"fromSource"`
	ToSource   string `json:"toSource"`
	FromAlgo   int64  `json:"fromAlgo"`
	ToAlgo     int64  `json:"toAlgo"`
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

type trendsResponse struct {
	From    string                    `json:"from"`
	To      string                    `json:"to"`
	Days    []model.DaySummary        `json:"days"`
	Seams   []seamMarker              `json:"seams"`
	Summary map[string]*metricSummary `json:"summary"`
}

func (s *Server) handleTrends(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	metrics := model.CanonicalMetrics
	if raw := r.URL.Query().Get("metrics"); strings.TrimSpace(raw) != "" {
		known := make(map[string]bool, len(model.CanonicalMetrics))
		for _, k := range model.CanonicalMetrics {
			known[k] = true
		}
		metrics = nil
		for _, m := range strings.Split(raw, ",") {
			m = strings.TrimSpace(m)
			if m == "" {
				continue
			}
			if !known[m] {
				writeError(w, http.StatusBadRequest, "unknown metric "+m)
				return
			}
			metrics = append(metrics, m)
		}
	}
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if len(days) == 0 {
		writeJSON(w, http.StatusOK, trendsResponse{Days: []model.DaySummary{}, Seams: []seamMarker{}, Summary: map[string]*metricSummary{}})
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
	resp := trendsResponse{From: from, To: to, Days: []model.DaySummary{}, Seams: []seamMarker{}, Summary: map[string]*metricSummary{}}
	for _, d := range view {
		resp.Days = append(resp.Days, d.ToSummary())
	}
	makeSeam := func(prev, cur model.DayPoint) seamMarker {
		reason := "provenance_change"
		sourceChanged := prev.Source != cur.Source
		algoChanged := prev.AlgoVersion != cur.AlgoVersion
		switch {
		case sourceChanged && algoChanged:
			reason = "source_and_algo_change"
		case sourceChanged:
			reason = "source_change"
		case algoChanged:
			reason = "algo_change"
		}
		return seamMarker{
			Date: cur.Date, Reason: reason, FromSource: prev.Source, ToSource: cur.Source,
			FromAlgo: prev.AlgoVersion, ToAlgo: cur.AlgoVersion,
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
		if prev.Source == cur.Source && prev.AlgoVersion == cur.AlgoVersion {
			continue
		}
		resp.Seams = append(resp.Seams, makeSeam(prev, cur))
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
			if v := d.Get(m); v != nil {
				vals = append(vals, *v)
				latest = v
			}
		}
		ms := &metricSummary{Count: len(vals), Latest: latest, Baseline28d: baselineAt(days, toIdx, m, 28)}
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
	writeJSON(w, http.StatusOK, resp)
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

func sessionRows(sessions []model.Session, offsetMin int) []model.SessionRow {
	out := make([]model.SessionRow, 0, len(sessions))
	for _, x := range sessions {
		row := model.SessionRow{
			ID: x.ID, StartTsMs: x.StartTs * 1000,
			Type: x.Type, Status: x.Status, DurationMin: x.DurationMin,
			Strain: x.Strain, Calories: x.Calories, MaxHr: x.MaxHr, AvgHr: x.AvgHr, Source: x.Source,
			Date: time.Unix(x.StartTs+int64(offsetMin)*60, 0).UTC().Format("2006-01-02"),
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
	// Trailing baseline uses the window days strictly prior to the target day
	// so today's reading does not dampen its own delta. Index 0 falls back to
	// including itself because no prior day exists.
	start := idx - window
	if start < 0 {
		start = 0
	}
	end := idx - 1
	if idx == 0 {
		end = 0
	}
	var vals []float64
	for i := start; i <= end; i++ {
		if v := days[i].Get(key); v != nil {
			vals = append(vals, *v)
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
