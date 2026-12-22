package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"openstrap-local/internal/insights"
	"openstrap-local/internal/model"
)

func clampWindowDays(n int) int {
	if n < 7 {
		return 7
	}
	if n > 3650 {
		return 3650
	}
	return n
}

func (s *Server) handleDeterministic(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	windowDays := 90
	switch r.URL.Query().Get("window") {
	case "30":
		windowDays = 30
	case "90":
		windowDays = 90
	case "365":
		windowDays = 365
	case "all":
		windowDays = 0
	}
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	sessions, _ := s.Store.AllSessions(ctx)
	annotations, _ := s.Store.ListAnnotations(ctx, "", "", "")
	tel, _ := s.Engine.Telemetry(ctx)
	res := insights.Compute(insights.Input{
		Days: days, Sessions: sessions, Annotations: annotations, Telemetry: tel,
		BandEvents: s.Store.CountBandEvents(ctx), TZOffsetMin: s.Store.TZOffsetMinutes(ctx),
		WindowDays: windowDays, Now: time.Now().UTC(),
	})
	if windowDays == 0 {
		res.WindowDays = len(days)
	}
	writeJSON(w, http.StatusOK, res)
}

func parseWindowDays(raw string) int {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "30":
		return 30
	case "90", "":
		return 90
	case "365":
		return 365
	case "all":
		return 0
	}
	if n, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && n > 0 {
		return clampWindowDays(n)
	}
	return 90
}

func (s *Server) handleAIDossier(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := r.URL.Query()
	preset := strings.ToLower(strings.TrimSpace(q.Get("preset")))
	if preset == "" {
		preset = "executive"
	}
	if !insights.IsValidPreset(preset) {
		writeError(w, http.StatusBadRequest, "unknown preset "+preset)
		return
	}
	windowDays := parseWindowDays(q.Get("window"))
	question := q.Get("question")
	days, err := s.Store.LoadDayPoints(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	sessions, _ := s.Store.AllSessions(ctx)
	annotations, _ := s.Store.ListAnnotations(ctx, "", "", "")
	tel, _ := s.Engine.Telemetry(ctx)
	res := insights.Compute(insights.Input{
		Days: days, Sessions: sessions, Annotations: annotations, Telemetry: tel,
		BandEvents: s.Store.CountBandEvents(ctx), TZOffsetMin: s.Store.TZOffsetMinutes(ctx),
		WindowDays: windowDays, Now: time.Now().UTC(),
	})
	if windowDays == 0 {
		res.WindowDays = len(days)
	}
	bundle := insights.BuildPromptBundle(res, days, preset, question)
	writeJSON(w, http.StatusOK, bundle)
}

func (s *Server) handleAIConfigGet(w http.ResponseWriter, r *http.Request) {
	cfg, err := s.AI.PublicConfig(r.Context())
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleAIConfigPut(w http.ResponseWriter, r *http.Request) {
	var in insights.ConfigInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if err := s.AI.SaveConfig(r.Context(), in); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cfg, err := s.AI.PublicConfig(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleAIConfigDelete(w http.ResponseWriter, r *http.Request) {
	if err := s.AI.ClearConfig(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	cfg, err := s.AI.PublicConfig(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleAITest(w http.ResponseWriter, r *http.Request) {
	var in insights.ConfigInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if err := dec.Decode(&in); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	ok, latency, modelName, err := s.AI.TestConfig(r.Context(), in)
	resp := map[string]any{"ok": ok, "latencyMs": latency, "model": modelName}
	if err != nil {
		resp["error"] = err.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

type analyzeRequest struct {
	Preset       string `json:"preset"`
	WindowDays   int    `json:"windowDays"`
	Question     string `json:"question"`
	Mode         string `json:"mode"`
	AllowOffline bool   `json:"allowOffline"`
}

func (s *Server) handleAIAnalyze(w http.ResponseWriter, r *http.Request) {
	var req analyzeRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if req.WindowDays <= 0 {
		req.WindowDays = 90
	}
	req.WindowDays = clampWindowDays(req.WindowDays)
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		if req.AllowOffline {
			cfg, err := s.AI.PublicConfig(r.Context())
			if err != nil || !cfg.Configured {
				mode = "offline"
			} else {
				mode = "byok"
			}
		} else {
			mode = "byok"
		}
	}
	if mode != "offline" && mode != "byok" {
		writeError(w, http.StatusBadRequest, "mode must be offline or byok")
		return
	}
	days, err := s.Store.LoadDayPoints(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	sessions, _ := s.Store.AllSessions(r.Context())
	annotations, _ := s.Store.ListAnnotations(r.Context(), "", "", "")
	tel, _ := s.Engine.Telemetry(r.Context())
	res := insights.Compute(insights.Input{
		Days: days, Sessions: sessions, Annotations: annotations, Telemetry: tel,
		BandEvents: s.Store.CountBandEvents(r.Context()), TZOffsetMin: s.Store.TZOffsetMinutes(r.Context()),
		WindowDays: req.WindowDays, Now: time.Now().UTC(),
	})
	var report *model.AIReport
	if mode == "offline" {
		report, err = s.AI.GenerateOfflineReport(r.Context(), req.Preset, req.WindowDays, req.Question, res, days)
	} else {
		report, err = s.AI.GenerateReport(r.Context(), req.Preset, req.WindowDays, req.Question, res, days)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, report)
}

func (s *Server) handleAIReports(w http.ResponseWriter, r *http.Request) {
	reports, err := s.Store.ListAIReports(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if reports == nil {
		reports = []model.AIReport{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"reports": reports})
}

func (s *Server) handleAIReportDelete(w http.ResponseWriter, r *http.Request) {
	ok, err := s.Store.DeleteAIReport(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "report not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
