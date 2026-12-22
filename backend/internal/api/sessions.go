package api

import (
	"net/http"
	"sort"
	"time"

	"openstrap-local/internal/model"
)

type sessionTypeStat struct {
	Type                  string   `json:"type"`
	Count                 int      `json:"count"`
	TotalMin              float64  `json:"totalMin"`
	AvgDurationMin        *float64 `json:"avgDurationMin"`
	AvgStrain             *float64 `json:"avgStrain"`
	AvgMaxHr              *float64 `json:"avgMaxHr"`
	AvgCalories           *float64 `json:"avgCalories"`
	NextDayReadinessDelta *float64 `json:"nextDayReadinessDelta"`
	NextDayHrvPctDelta    *float64 `json:"nextDayHrvPctDelta"`
}

type weeklyVolumePoint struct {
	Week          string  `json:"week"`
	StartDate     string  `json:"startDate"`
	EndDate       string  `json:"endDate"`
	Sessions      int     `json:"sessions"`
	TotalMin      float64 `json:"totalMin"`
	TotalStrain   float64 `json:"totalStrain"`
	TotalCalories float64 `json:"totalCalories"`
}

type sessionsResponse struct {
	TotalCount   int                 `json:"totalCount"`
	Sessions     []model.SessionRow  `json:"sessions"`
	ByType       []sessionTypeStat   `json:"byType"`
	WeeklyVolume []weeklyVolumePoint `json:"weeklyVolume"`
}

func (s *Server) handleSessionByID(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	session, err := s.Store.SessionByID(ctx, r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if session == nil {
		writeError(w, http.StatusNotFound, "session not found")
		return
	}
	var day any
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	for i := range days {
		if days[i].Date == session.Date {
			summary := days[i].ToSummary()
			day = &summary
			break
		}
	}
	startMs := session.StartTsMs
	endMs := startMs
	if session.EndTsMs != nil && *session.EndTsMs > endMs {
		endMs = *session.EndTsMs
	}
	if endMs <= startMs && session.DurationMin != nil && *session.DurationMin > 0 {
		endMs = startMs + int64(*session.DurationMin*60000)
	}
	if endMs <= startMs {
		endMs = startMs + 1000
	}
	hasOneHz, err := s.Engine.HasOneHzOverlap(ctx, startMs, endMs)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"session":  session,
		"day":      day,
		"hasOneHz": hasOneHz,
	})
}

func (s *Server) handleSessions(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	typ := r.URL.Query().Get("type")
	offset := s.Store.TZOffsetMinutes(ctx)
	sessions, _, err := s.Store.Sessions(ctx, from, to, typ, offset)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	days, _ := s.Store.LoadDayPoints(ctx)
	resp := sessionsResponse{
		TotalCount:   len(sessions),
		Sessions:     sessionRows(sessions, offset),
		ByType:       []sessionTypeStat{},
		WeeklyVolume: buildWeeklyVolume(sessions, offset),
	}
	type acc struct {
		count      int
		totalMin   float64
		durs       []float64
		strain     []float64
		maxHr      []float64
		calories   []float64
		readinessD []float64
		hrvPctD    []float64
	}
	groups := map[string]*acc{}
	for _, x := range sessions {
		a := groups[x.Type]
		if a == nil {
			a = &acc{}
			groups[x.Type] = a
		}
		a.count++
		if x.DurationMin != nil {
			a.totalMin += *x.DurationMin
			a.durs = append(a.durs, *x.DurationMin)
		}
		if x.Strain != nil {
			a.strain = append(a.strain, *x.Strain)
		}
		if x.MaxHr != nil {
			a.maxHr = append(a.maxHr, *x.MaxHr)
		}
		if x.Calories != nil {
			a.calories = append(a.calories, *x.Calories)
		}
		sessionDay := time.Unix(x.StartTs+int64(offset)*60, 0).UTC().Format("2006-01-02")
		nd := shiftDay(sessionDay, 1)
		nextDay, ok := dayByDate(days, nd)
		if !ok {
			continue
		}
		if base := baselineBefore(days, nd, "readiness", 28); base != nil {
			if v := nextDay.Get("readiness"); v != nil {
				a.readinessD = append(a.readinessD, *v-*base)
			}
		}
		if base := baselineBefore(days, nd, "rmssd", 28); base != nil && *base != 0 {
			if v := nextDay.Get("rmssd"); v != nil {
				a.hrvPctD = append(a.hrvPctD, (*v-*base) / *base * 100)
			}
		}
	}
	for typ, a := range groups {
		resp.ByType = append(resp.ByType, sessionTypeStat{
			Type: typ, Count: a.count, TotalMin: a.totalMin,
			AvgDurationMin: meanOfPtr(a.durs), AvgStrain: meanOfPtr(a.strain),
			AvgMaxHr: meanOfPtr(a.maxHr), AvgCalories: meanOfPtr(a.calories),
			NextDayReadinessDelta: meanOfPtr(a.readinessD), NextDayHrvPctDelta: meanOfPtr(a.hrvPctD),
		})
	}
	sort.Slice(resp.ByType, func(i, j int) bool {
		if resp.ByType[i].Count != resp.ByType[j].Count {
			return resp.ByType[i].Count > resp.ByType[j].Count
		}
		return resp.ByType[i].Type < resp.ByType[j].Type
	})
	writeJSON(w, http.StatusOK, resp)
}

func buildWeeklyVolume(sessions []model.Session, offsetMin int) []weeklyVolumePoint {
	type acc struct {
		start, end string
		n          int
		min        float64
		strain     float64
		calories   float64
	}
	groups := map[string]*acc{}
	var keys []string
	for _, x := range sessions {
		t, err := time.Parse("2006-01-02", time.Unix(x.StartTs+int64(offsetMin)*60, 0).UTC().Format("2006-01-02"))
		if err != nil {
			continue
		}
		wd := int(t.Weekday())
		if wd == 0 {
			wd = 7
		}
		monday := t.AddDate(0, 0, -(wd - 1))
		key := monday.Format("2006-01-02")
		a := groups[key]
		if a == nil {
			a = &acc{start: key, end: monday.AddDate(0, 0, 6).Format("2006-01-02")}
			groups[key] = a
			keys = append(keys, key)
		}
		a.n++
		if x.DurationMin != nil {
			a.min += *x.DurationMin
		}
		if x.Strain != nil {
			a.strain += *x.Strain
		}
		if x.Calories != nil {
			a.calories += *x.Calories
		}
	}
	sort.Strings(keys)
	out := make([]weeklyVolumePoint, 0, len(keys))
	for _, k := range keys {
		a := groups[k]
		out = append(out, weeklyVolumePoint{
			Week: k, StartDate: a.start, EndDate: a.end, Sessions: a.n,
			TotalMin: a.min, TotalStrain: a.strain, TotalCalories: a.calories,
		})
	}
	return out
}

func dayByDate(days []model.DayPoint, date string) (model.DayPoint, bool) {
	for i := len(days) - 1; i >= 0; i-- {
		if days[i].Date == date {
			return days[i], true
		}
		if days[i].Date < date {
			break
		}
	}
	return model.DayPoint{}, false
}

// baselineBefore is the mean of key over the 28 calendar days before date.
func baselineBefore(days []model.DayPoint, date, key string, window int) *float64 {
	t, err := time.Parse("2006-01-02", date)
	if err != nil {
		return nil
	}
	start := t.AddDate(0, 0, -window)
	var vals []float64
	for _, d := range days {
		if d.Date >= date {
			continue
		}
		dt, err := time.Parse("2006-01-02", d.Date)
		if err != nil || dt.Before(start) {
			continue
		}
		if v := d.Get(key); v != nil {
			vals = append(vals, *v)
		}
	}
	return meanOfPtr(vals)
}
