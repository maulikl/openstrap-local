package api

import (
	"encoding/json"
	"net/http"
	"os"
	"time"

	"openstrap-local/internal/sqlguard"
)

type sqlRequest struct {
	SQL string `json:"sql"`
}

func (s *Server) handleSQLSchema(w http.ResponseWriter, r *http.Request) {
	resp, err := s.Engine.SchemaResponse(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSQLQuery(w http.ResponseWriter, r *http.Request) {
	var req sqlRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	if req.SQL == "" {
		writeError(w, http.StatusBadRequest, "sql is required")
		return
	}
	res, err := s.Engine.Query(r.Context(), req.SQL, 5000)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSQLExport(w http.ResponseWriter, r *http.Request) {
	var req sqlRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	clean, err := sqlguard.CleanExport(req.SQL)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	format := r.URL.Query().Get("format")
	if format == "" {
		format = "csv"
	}
	stamp := time.Now().UTC().Format("20060102-150405")
	switch format {
	case "csv":
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="openstrap-export-`+stamp+`.csv"`)
		if err := s.Engine.ExportCSV(r.Context(), clean, w); err != nil {
			// Headers are already sent; the body simply stops.
			return
		}
	case "parquet":
		path, err := s.Engine.ExportParquet(r.Context(), clean)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		defer os.Remove(path)
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", `attachment; filename="openstrap-export-`+stamp+`.parquet"`)
		http.ServeFile(w, r, path)
	default:
		writeError(w, http.StatusBadRequest, "format must be csv or parquet")
	}
}
