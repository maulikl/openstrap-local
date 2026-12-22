// Package api implements every endpoint in docs/API_CONTRACT.md and serves the
// built SPA with an index.html fallback for non-API routes.
package api

import (
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"runtime/debug"
	"strings"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/ingest"
	"openstrap-local/internal/insights"
	"openstrap-local/internal/store"
)

// Server holds the HTTP dependencies.
type Server struct {
	Store       *store.Store
	Engine      *analytics.Engine
	Ingester    *ingest.Ingester
	Watcher     *ingest.Watcher
	AI          *insights.AIService
	DataDir     string
	StaticDir   string
	Version     string
	AuthToken   string
	CORSOrigins []string
}

// New creates the server. Optional AUTH_TOKEN and CORS_ORIGINS environment
// variables configure bearer auth and cross-origin access.
func New(st *store.Store, eng *analytics.Engine, ing *ingest.Ingester, watcher *ingest.Watcher, dataDir, staticDir, version string) *Server {
	var origins []string
	for _, o := range strings.Split(os.Getenv("CORS_ORIGINS"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			origins = append(origins, o)
		}
	}
	return &Server{
		Store: st, Engine: eng, Ingester: ing, Watcher: watcher,
		AI: insights.NewAIService(st), DataDir: dataDir, StaticDir: staticDir, Version: version,
		AuthToken: strings.TrimSpace(os.Getenv("AUTH_TOKEN")), CORSOrigins: origins,
	}
}

// Handler builds the router.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/health", s.handleHealth)
	mux.HandleFunc("GET /api/v1/status", s.handleStatus)
	mux.HandleFunc("POST /api/v1/uploads", s.handleUpload)
	mux.HandleFunc("GET /api/v1/uploads", s.handleListUploads)
	mux.HandleFunc("POST /api/v1/uploads/scan-inbox", s.handleScanInbox)

	mux.HandleFunc("GET /api/v1/overview", s.handleOverview)
	mux.HandleFunc("GET /api/v1/trends", s.handleTrends)
	mux.HandleFunc("GET /api/v1/trends/scatter", s.handleTrendsScatter)
	mux.HandleFunc("GET /api/v1/cohorts", s.handleCohorts)
	mux.HandleFunc("GET /api/v1/days/{date}", s.handleDay)

	mux.HandleFunc("GET /api/v1/raw/ranges", s.handleRawRanges)
	mux.HandleFunc("GET /api/v1/raw/series", s.handleRawSeries)
	mux.HandleFunc("GET /api/v1/raw/rr", s.handleRawRR)
	mux.HandleFunc("GET /api/v1/raw/band", s.handleRawBand)

	mux.HandleFunc("GET /api/v1/sessions", s.handleSessions)
	mux.HandleFunc("GET /api/v1/sessions/{id}", s.handleSessionByID)
	mux.HandleFunc("GET /api/v1/insights/deterministic", s.handleDeterministic)

	mux.HandleFunc("GET /api/v1/ai/config", s.handleAIConfigGet)
	mux.HandleFunc("PUT /api/v1/ai/config", s.handleAIConfigPut)
	mux.HandleFunc("DELETE /api/v1/ai/config", s.handleAIConfigDelete)
	mux.HandleFunc("POST /api/v1/ai/test", s.handleAITest)
	mux.HandleFunc("POST /api/v1/ai/analyze", s.handleAIAnalyze)
	mux.HandleFunc("GET /api/v1/ai/reports", s.handleAIReports)
	mux.HandleFunc("DELETE /api/v1/ai/reports/{id}", s.handleAIReportDelete)
	mux.HandleFunc("GET /api/v1/ai/dossier", s.handleAIDossier)

	mux.HandleFunc("GET /api/v1/annotations", s.handleAnnotations)
	mux.HandleFunc("POST /api/v1/annotations", s.handleAnnotationCreate)
	mux.HandleFunc("PUT /api/v1/annotations/{id}", s.handleAnnotationUpdate)
	mux.HandleFunc("DELETE /api/v1/annotations/{id}", s.handleAnnotationDelete)
	mux.HandleFunc("GET /api/v1/annotations/{id}/impact", s.handleAnnotationImpact)

	mux.HandleFunc("GET /api/v1/sql/schema", s.handleSQLSchema)
	mux.HandleFunc("POST /api/v1/sql/query", s.handleSQLQuery)
	mux.HandleFunc("POST /api/v1/sql/export", s.handleSQLExport)
	mux.HandleFunc("GET /api/v1/sql/saved", s.handleSQLSavedList)
	mux.HandleFunc("POST /api/v1/sql/saved", s.handleSQLSavedCreate)
	mux.HandleFunc("DELETE /api/v1/sql/saved/{id}", s.handleSQLSavedDelete)

	mux.HandleFunc("GET /api/v1/domain", s.handleDomain)

	mux.HandleFunc("/", s.handleStatic)
	return s.middleware(mux)
}

func (s *Server) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("panic serving %s %s: %v\n%s", r.Method, r.URL.Path, rec, debug.Stack())
				writeError(w, http.StatusInternalServerError, "internal server error")
			}
		}()
		w.Header().Add("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, X-API-Key, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if origin := r.Header.Get("Origin"); origin != "" && s.originAllowed(origin, r) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if s.authRequired(r) && !s.authorized(r) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) authRequired(r *http.Request) bool {
	if s.AuthToken == "" {
		return false
	}
	if !strings.HasPrefix(r.URL.Path, "/api/v1/") {
		return false
	}
	if r.Method == http.MethodGet && r.URL.Path == "/api/v1/health" {
		return false
	}
	return true
}

func (s *Server) authorized(r *http.Request) bool {
	want := []byte(s.AuthToken)
	if got := r.Header.Get("X-API-Key"); got != "" {
		if subtle.ConstantTimeCompare([]byte(got), want) == 1 {
			return true
		}
	}
	auth := r.Header.Get("Authorization")
	const prefix = "Bearer "
	if len(auth) >= len(prefix) && strings.EqualFold(auth[:len(prefix)], prefix) {
		token := strings.TrimSpace(auth[len(prefix):])
		if token != "" && subtle.ConstantTimeCompare([]byte(token), want) == 1 {
			return true
		}
	}
	return false
}

func (s *Server) originAllowed(origin string, r *http.Request) bool {
	if origin == "" {
		return false
	}
	if len(s.CORSOrigins) > 0 {
		for _, allowed := range s.CORSOrigins {
			if origin == allowed {
				return true
			}
		}
		return false
	}
	switch origin {
	case "http://localhost:5173", "http://127.0.0.1:5173",
		"http://localhost:8080", "http://127.0.0.1:8080":
		return true
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return origin == scheme+"://"+r.Host
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		log.Printf("encode response: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"error": msg})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	days, _, _ := s.Store.DailyDateRange(ctx)
	_, _, _, _, hasRaw, _ := s.Engine.Counts(ctx)
	counts, _ := s.Store.Counts(ctx)
	hasBand := counts.BatteryRows > 0 || counts.BandEvents > 0 || counts.RawFrames > 0 || counts.ArchiveBuckets > 0
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           true,
		"version":      s.Version,
		"hasData":      days != "" || hasRaw || counts.Sessions > 0 || hasBand,
		"duckdbReady":  s.Engine.Ready(),
		"authRequired": s.AuthToken != "",
	})
}

// handleStatic serves the SPA, falling back to index.html for client routes.
func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	clean := path.Clean("/" + r.URL.Path)
	file := filepath.Join(s.StaticDir, filepath.FromSlash(clean))
	if !strings.HasPrefix(file, filepath.Clean(s.StaticDir)) {
		writeError(w, http.StatusBadRequest, "bad path")
		return
	}
	if info, err := os.Stat(file); err == nil && !info.IsDir() {
		switch {
		case strings.HasPrefix(clean, "/assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case strings.EqualFold(filepath.Base(clean), "index.html"):
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeFile(w, r, file)
		return
	}
	index := filepath.Join(s.StaticDir, "index.html")
	if _, err := os.Stat(index); err == nil {
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, index)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name": "OpenStrap Local API", "version": s.Version,
		"note": "No built SPA found at STATIC_DIR; this is the API root.",
	})
}
