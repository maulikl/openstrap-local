package api

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"openstrap-local/internal/ingest"
	"openstrap-local/internal/model"
)

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	counts, err := s.Store.Counts(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	onehz, rr, minTs, maxTs, _, err := s.Engine.Counts(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	counts.OneHzRows = int(onehz)
	counts.RRRows = int(rr)

	snap, err := s.Store.LatestSnapshot(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	algo, err := s.Store.AlgoVersions(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	dailyMin, dailyMax, err := s.Store.DailyDateRange(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	sessMin, sessMax, hasSess, err := s.Store.SessionTsRange(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var sessionRange *model.TsRange
	if hasSess {
		sessionRange = &model.TsRange{MinTsMs: sessMin * 1000, MaxTsMs: sessMax * 1000}
	}
	resp := model.StatusResponse{
		HasData:        counts.Days > 0 || onehz > 0 || rr > 0 || counts.Sessions > 0 || counts.BatteryRows > 0 || counts.BandEvents > 0,
		LatestSnapshot: snap,
		Counts:         counts,
		DateRanges: model.DateRanges{
			Daily:    model.DateRange{Min: dailyMin, Max: dailyMax},
			OneHz:    model.TsRange{MinTsMs: minTs, MaxTsMs: maxTs},
			Sessions: sessionRange,
		},
		Storage: model.Storage{
			SnapshotsBytes: dirBytes(filepath.Join(s.DataDir, "snapshots")),
			ParquetBytes:   s.Engine.ParquetBytes(),
			MetaBytes:      s.metaBytes(),
		},
		AlgoVersions:  algo,
		SchemaVersion: 0,
		InboxPath:     s.Ingester.InboxPath(),
	}
	if snap != nil {
		resp.SchemaVersion = snap.SchemaVersion
	}
	if resp.AlgoVersions == nil {
		resp.AlgoVersions = []int64{}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) metaBytes() int64 {
	var total int64
	for _, name := range []string{"meta.sqlite", "meta.sqlite-wal", "meta.sqlite-shm"} {
		if info, err := os.Stat(filepath.Join(s.DataDir, name)); err == nil {
			total += info.Size()
		}
	}
	return total
}

func dirBytes(dir string) int64 {
	var total int64
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if info, e := d.Info(); e == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}

const maxUploadBytes = int64(2) << 30

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	if err := s.Ingester.EnsureDirs(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes+int64(64)<<20)
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "expected multipart/form-data: "+err.Error())
		return
	}
	force := r.URL.Query().Get("force") == "true" || r.URL.Query().Get("force") == "1"
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, "read multipart: "+err.Error())
			return
		}
		if part.FormName() != "file" {
			_, _ = io.Copy(io.Discard, part)
			part.Close()
			continue
		}
		filename := filepath.Base(part.FileName())
		if filename == "." || filename == "" {
			filename = "upload.db"
		}
		tmp, err := os.CreateTemp(filepath.Join(s.DataDir, "tmp"), "upload-*")
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		tmpPath := tmp.Name()
		n, copyErr := io.Copy(tmp, io.LimitReader(part, maxUploadBytes+1))
		closeErr := tmp.Close()
		part.Close()
		if copyErr != nil || closeErr != nil {
			os.Remove(tmpPath)
			writeError(w, http.StatusBadRequest, "write upload: "+fmt.Sprint(firstErr(copyErr, closeErr)))
			return
		}
		if n > maxUploadBytes {
			os.Remove(tmpPath)
			writeError(w, http.StatusRequestEntityTooLarge, "file exceeds the 2 GB limit")
			return
		}
		if n == 0 {
			os.Remove(tmpPath)
			writeError(w, http.StatusBadRequest, "uploaded file is empty")
			return
		}
		run, err := s.Ingester.IngestFile(r.Context(), tmpPath, filename, force)
		os.Remove(tmpPath)
		if err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, ingest.ErrInvalidUpload) {
				status = http.StatusBadRequest
			}
			writeError(w, status, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, run)
		return
	}
	writeError(w, http.StatusBadRequest, "multipart field 'file' is required")
}

func firstErr(errs ...error) error {
	for _, e := range errs {
		if e != nil {
			return e
		}
	}
	return nil
}

func (s *Server) handleListUploads(w http.ResponseWriter, r *http.Request) {
	limit := queryInt(r, "limit", 100)
	runs, err := s.Store.ListUploads(r.Context(), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if runs == nil {
		runs = []model.UploadRun{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"uploads": runs})
}

func (s *Server) handleScanInbox(w http.ResponseWriter, r *http.Request) {
	scanned, runs, err := s.Watcher.ScanInbox(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if runs == nil {
		runs = []model.UploadRun{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"scanned": scanned, "ingested": runs})
}

func (s *Server) handleDomain(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	counts, err := s.Store.DomainCounts(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if counts == nil {
		counts = map[string]int{}
	}
	limit := queryInt(r, "limit", 100)
	if limit <= 0 {
		limit = 100
	}
	if limit > 1000 {
		limit = 1000
	}
	rows, err := s.Store.ListDomainRows(ctx, strings.TrimSpace(r.URL.Query().Get("table")), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if rows == nil {
		rows = []model.DomainRow{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"counts": counts, "rows": rows})
}

func queryInt(r *http.Request, name string, def int) int {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}

// parseFields splits and validates a comma-separated field list.
func parseFields(raw string, def []string, valid func(string) bool) ([]string, error) {
	if strings.TrimSpace(raw) == "" {
		return def, nil
	}
	var out []string
	for _, f := range strings.Split(raw, ",") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		if !valid(f) {
			return nil, fmt.Errorf("unknown field %q", f)
		}
		out = append(out, f)
	}
	if len(out) == 0 {
		return def, nil
	}
	return out, nil
}
