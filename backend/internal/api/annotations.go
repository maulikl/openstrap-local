package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"openstrap-local/internal/insights"
	"openstrap-local/internal/model"
)

type annotationInput struct {
	Date     string   `json:"date"`
	EndDate  string   `json:"endDate"`
	Category string   `json:"category"`
	Title    string   `json:"title"`
	Notes    string   `json:"notes"`
	Tags     []string `json:"tags"`
}

func validDate(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

func normalizeTags(tags []string) []string {
	if tags == nil {
		return []string{}
	}
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		t = strings.TrimSpace(t)
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}

func (s *Server) handleAnnotations(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	list, err := s.Store.ListAnnotations(r.Context(), q.Get("from"), q.Get("to"), q.Get("category"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []model.Annotation{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"annotations": list, "count": len(list)})
}

func (s *Server) handleAnnotationCreate(w http.ResponseWriter, r *http.Request) {
	var in annotationInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	in.Date = strings.TrimSpace(in.Date)
	in.EndDate = strings.TrimSpace(in.EndDate)
	if !validDate(in.Date) {
		writeError(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
		return
	}
	if in.EndDate != "" {
		if !validDate(in.EndDate) || in.EndDate < in.Date {
			writeError(w, http.StatusBadRequest, "endDate must be YYYY-MM-DD on or after date")
			return
		}
	}
	title := strings.TrimSpace(in.Title)
	if title == "" {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}
	category := strings.ToLower(strings.TrimSpace(in.Category))
	if category == "" {
		category = "note"
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	ann := model.Annotation{
		ID: fmt.Sprintf("ann_%d", time.Now().UnixNano()), Date: in.Date, EndDate: in.EndDate,
		Category: category, Title: title, Notes: in.Notes, Tags: normalizeTags(in.Tags),
		CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.SaveAnnotation(r.Context(), ann); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ann)
}

func (s *Server) handleAnnotationUpdate(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	existing, err := s.Store.GetAnnotation(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if existing == nil {
		writeError(w, http.StatusNotFound, "annotation not found")
		return
	}
	var in annotationInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	ann := *existing
	if v := strings.TrimSpace(in.Date); v != "" {
		if !validDate(v) {
			writeError(w, http.StatusBadRequest, "date must be YYYY-MM-DD")
			return
		}
		ann.Date = v
	}
	if v := strings.TrimSpace(in.EndDate); v != "" {
		if !validDate(v) || v < ann.Date {
			writeError(w, http.StatusBadRequest, "endDate must be YYYY-MM-DD on or after date")
			return
		}
		ann.EndDate = v
	}
	if v := strings.ToLower(strings.TrimSpace(in.Category)); v != "" {
		ann.Category = v
	}
	if v := strings.TrimSpace(in.Title); v != "" {
		ann.Title = v
	}
	if in.Notes != "" {
		ann.Notes = in.Notes
	}
	if in.Tags != nil {
		ann.Tags = normalizeTags(in.Tags)
	}
	ann.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	if err := s.Store.SaveAnnotation(r.Context(), ann); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ann)
}

func (s *Server) handleAnnotationDelete(w http.ResponseWriter, r *http.Request) {
	ok, err := s.Store.DeleteAnnotation(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "annotation not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAnnotationImpact(w http.ResponseWriter, r *http.Request) {
	ann, err := s.Store.GetAnnotation(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if ann == nil {
		writeError(w, http.StatusNotFound, "annotation not found")
		return
	}
	days, err := s.Store.LoadDayPoints(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	impact := insights.EvaluateAnnotationImpact(days, *ann)
	writeJSON(w, http.StatusOK, impact)
}
