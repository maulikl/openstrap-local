package api

import (
	"net/http"
	"strconv"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/store"
)

func (s *Server) handleRawRanges(w http.ResponseWriter, r *http.Request) {
	ranges, err := s.Engine.RawRanges(r.Context(), s.Store)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ranges)
}

func (s *Server) rawWindow(r *http.Request) (int64, int64) {
	q := r.URL.Query()
	fromStr, toStr := q.Get("from"), q.Get("to")
	if fromStr != "" && toStr != "" {
		if from, err1 := strconv.ParseInt(fromStr, 10, 64); err1 == nil {
			if to, err2 := strconv.ParseInt(toStr, 10, 64); err2 == nil {
				return from, to
			}
		}
	}
	ranges, err := s.Engine.RawRanges(r.Context(), s.Store)
	if err != nil || !ranges.HasRaw {
		return 0, 0
	}
	if fromStr != "" {
		if from, err := strconv.ParseInt(fromStr, 10, 64); err == nil {
			return from, ranges.MaxTsMs
		}
	}
	if toStr != "" {
		if to, err := strconv.ParseInt(toStr, 10, 64); err == nil {
			return ranges.MinTsMs, to
		}
	}
	return ranges.MinTsMs, ranges.MaxTsMs
}

func (s *Server) handleRawSeries(w http.ResponseWriter, r *http.Request) {
	from, to := s.rawWindow(r)
	q := r.URL.Query()
	var device *string
	if q.Has("device") {
		d := q.Get("device")
		device = &d
	}
	fields, err := parseFields(q.Get("fields"), analytics.DefaultRawFields, analytics.ValidField)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	px := queryInt(r, "px", 4000)
	res, err := s.Engine.RawSeries(r.Context(), from, to, device, fields, px)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleRawRR(w http.ResponseWriter, r *http.Request) {
	from, to := s.rawWindow(r)
	q := r.URL.Query()
	var device *string
	if q.Has("device") {
		d := q.Get("device")
		device = &d
	}
	px := queryInt(r, "px", 4000)
	res, err := s.Engine.RawRR(r.Context(), from, to, device, px)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

type rawArchiveSummary struct {
	Count   int            `json:"count"`
	Reasons map[string]int `json:"reasons"`
}

type rawBandResponse struct {
	Battery           []store.BatteryRow `json:"battery"`
	Events            []store.EventRow   `json:"events"`
	EventCounts       map[string]int     `json:"eventCounts"`
	RawArchiveSummary rawArchiveSummary  `json:"rawArchiveSummary"`
}

func (s *Server) handleRawBand(w http.ResponseWriter, r *http.Request) {
	from, to := s.rawWindow(r)
	q := r.URL.Query()
	if q.Get("from") == "" && q.Get("to") == "" && from == 0 && to == 0 {
		// No 1 Hz/RR raw range: band battery and events still need a window.
		if mn, mx, err := s.Store.BandTsRange(r.Context()); err == nil {
			from, to = mn, mx
		}
	}
	battery, events, counts, total, reasons, err := s.Store.BandData(r.Context(), from, to)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if battery == nil {
		battery = []store.BatteryRow{}
	}
	if events == nil {
		events = []store.EventRow{}
	}
	if counts == nil {
		counts = map[string]int{}
	}
	if reasons == nil {
		reasons = map[string]int{}
	}
	writeJSON(w, http.StatusOK, rawBandResponse{
		Battery: battery, Events: events, EventCounts: counts,
		RawArchiveSummary: rawArchiveSummary{Count: total, Reasons: reasons},
	})
}

func queryInt64(r *http.Request, name string, def int64) int64 {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return def
	}
	return n
}
