// Package ingest turns an uploaded openstrap export into the local store:
// a content-addressed gzipped snapshot, merged Parquet partitions and the
// meta.sqlite derived tables. It is deliberately schema-resilient: every table
// is introspected with PRAGMA table_xinfo, so schema v62, v65 and later all
// ingest as long as the columns we need still exist.
package ingest

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/codec"
	"openstrap-local/internal/model"
	"openstrap-local/internal/store"
)

// ErrInvalidUpload marks uploads rejected because the supplied file is not a
// valid OpenStrap SQLite snapshot (as opposed to a server-side failure).
var ErrInvalidUpload = errors.New("invalid upload")

func invalidf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalidUpload, fmt.Sprintf(format, args...))
}

// Ingester owns the ingest pipeline.
type Ingester struct {
	dataDir  string
	store    *store.Store
	engine   *analytics.Engine
	ingestMu sync.Mutex
}

// New creates an ingester.
func New(dataDir string, st *store.Store, eng *analytics.Engine) *Ingester {
	return &Ingester{dataDir: dataDir, store: st, engine: eng}
}

// EnsureDirs creates the inbox / snapshots / tmp directories.
func (i *Ingester) EnsureDirs() error {
	for _, d := range []string{
		filepath.Join(i.dataDir, "inbox"),
		filepath.Join(i.dataDir, "snapshots"),
		filepath.Join(i.dataDir, "tmp"),
	} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}
	return nil
}

// InboxPath returns DATA_DIR/inbox.
func (i *Ingester) InboxPath() string { return filepath.Join(i.dataDir, "inbox") }

// IngestFile ingests one .db or .db.gz file. force re-ingests even when the
// identical snapshot was already processed.
func (i *Ingester) IngestFile(ctx context.Context, srcPath, filename string, force bool) (model.UploadRun, error) {
	i.ingestMu.Lock()
	defer i.ingestMu.Unlock()
	start := time.Now()
	if err := i.EnsureDirs(); err != nil {
		return model.UploadRun{}, err
	}
	src, err := os.Open(srcPath)
	if err != nil {
		return model.UploadRun{}, err
	}
	defer src.Close()
	head := make([]byte, 2)
	n, _ := io.ReadFull(src, head)
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return model.UploadRun{}, err
	}
	compressed := n == 2 && head[0] == 0x1f && head[1] == 0x8b
	if !compressed {
		// Magic sniff: a raw upload must be a SQLite 3 database.
		if _, err := src.Seek(0, io.SeekStart); err != nil {
			return model.UploadRun{}, err
		}
		magic := make([]byte, 16)
		if _, err := io.ReadFull(src, magic); err != nil || string(magic) != "SQLite format 3\x00" {
			return model.UploadRun{}, invalidf("not a SQLite database (bad magic)")
		}
		if _, err := src.Seek(0, io.SeekStart); err != nil {
			return model.UploadRun{}, err
		}
	}

	// Hash the original bytes and stage a decompressed, read-only DB copy.
	hasher := sha256.New()
	if _, err := io.Copy(hasher, src); err != nil {
		return model.UploadRun{}, err
	}
	sha := hex.EncodeToString(hasher.Sum(nil))
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return model.UploadRun{}, err
	}
	snapPath := filepath.Join(i.dataDir, "snapshots", sha+".db.gz")
	if err := i.writeSnapshot(src, snapPath, compressed); err != nil {
		return model.UploadRun{}, err
	}
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return model.UploadRun{}, err
	}
	tmpDB, err := i.stageDatabase(src, compressed)
	if err != nil {
		return model.UploadRun{}, err
	}
	defer os.Remove(tmpDB)

	schemaVersion, err := readUserVersion(tmpDB)
	if err != nil {
		return model.UploadRun{}, invalidf("not a SQLite database: %v", err)
	}
	origInfo, _ := src.Stat()
	var snapBytes int64
	if origInfo != nil {
		snapBytes = origInfo.Size()
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	sn := model.Snapshot{
		ID: newID(), Filename: filename, SHA256: sha, Bytes: snapBytes,
		SchemaVersion: schemaVersion, Path: snapPath, CreatedAt: now,
	}
	prevSnapID := i.store.LatestSnapshotID(ctx)

	existing, duplicate, err := i.store.SaveSnapshot(ctx, sn)
	if err != nil {
		return model.UploadRun{}, err
	}
	if duplicate && !force && i.store.SnapshotIngested(ctx, existing.ID) {
		var stats model.UploadStats
		_ = json.Unmarshal([]byte(existing.StatsJSON), &stats)
		if stats.OneHzRows == 0 || i.hasRawParquet() {
			run := model.UploadRun{
				UploadID: newID(), SnapshotID: existing.ID, Status: "duplicate", Filename: filename, SHA256: sha,
				Bytes: snapBytes, SchemaVersion: schemaVersion, Duplicate: true,
				Stats: stats, CreatedAt: now,
			}
			if err := i.store.RecordUpload(ctx, run); err != nil {
				log.Printf("ingest: record duplicate upload %s: %v", filename, err)
				return model.UploadRun{}, fmt.Errorf("record upload: %w", err)
			}
			return run, nil
		}
	}
	snapshot := existing
	if snapshot == nil {
		snapshot = &sn
	}

	run := model.UploadRun{
		UploadID: newID(), SnapshotID: snapshot.ID, Status: "processing", Filename: filename, SHA256: sha,
		Bytes: snapBytes, SchemaVersion: schemaVersion, CreatedAt: now,
	}
	if err := i.store.RecordUpload(ctx, run); err != nil {
		log.Printf("ingest: record upload %s: %v", filename, err)
		return model.UploadRun{}, fmt.Errorf("record upload: %w", err)
	}

	failRun := func(cause error, stats model.UploadStats) (model.UploadRun, error) {
		run.Status = "error"
		run.Error = cause.Error()
		run.Stats = stats
		if err := i.store.UpdateUploadStats(ctx, run.UploadID, run.Status, stats, false); err != nil {
			log.Printf("ingest: update upload stats for %s: %v", run.UploadID, err)
		}
		if err := i.store.RecordUploadError(ctx, run.UploadID, cause.Error()); err != nil {
			log.Printf("ingest: record upload error for %s: %v", run.UploadID, err)
		}
		return run, cause
	}

	// Capture the pre-ingest snapshot summary before touching meta.sqlite.
	preDays := i.store.ExistingDaySet(ctx)
	preSessions := i.store.SessionCount(ctx)
	preOneHz, preRR := i.rawRowCounts(ctx)
	preSeams := i.seamDates(ctx)

	stats, err := i.ingestDB(ctx, tmpDB, snapshot.ID)
	stats.DurationMs = time.Since(start).Milliseconds()
	if err != nil {
		return failRun(err, stats)
	}
	// Refresh the materialised meta views and the raw-day summary.
	if err := i.engine.RefreshMeta(ctx, i.store); err != nil {
		log.Printf("ingest: refresh meta for snapshot %s: %v", snapshot.ID, err)
		return failRun(err, stats)
	}
	i.refreshRawDays(ctx)
	diff := i.computeUploadDiff(ctx, prevSnapID, preDays, preSessions, preOneHz, preRR, preSeams, stats)
	if err := i.store.UpdateUploadDiff(ctx, run.UploadID, diff); err != nil {
		log.Printf("ingest: update upload diff for %s: %v", run.UploadID, err)
	}
	run.Diff = &diff
	statsJSON, _ := json.Marshal(stats)
	if err := i.store.MarkSnapshotIngested(ctx, snapshot.ID, string(statsJSON)); err != nil {
		log.Printf("ingest: mark snapshot %s ingested: %v", snapshot.ID, err)
		return run, fmt.Errorf("mark snapshot ingested: %w", err)
	}
	run.Status = "done"
	run.Stats = stats
	run.Duplicate = false
	if err := i.store.UpdateUploadStats(ctx, run.UploadID, run.Status, stats, false); err != nil {
		log.Printf("ingest: update upload stats for %s: %v", run.UploadID, err)
		return run, fmt.Errorf("update upload stats: %w", err)
	}
	return run, nil
}

func (i *Ingester) hasRawParquet() bool {
	dirs := []string{
		filepath.Join(i.dataDir, "parquet", "onehz"),
		filepath.Join(i.dataDir, "parquet", "rr"),
	}
	for _, d := range dirs {
		found := false
		_ = filepath.WalkDir(d, func(path string, e os.DirEntry, err error) error {
			if err == nil && !e.IsDir() && strings.HasSuffix(e.Name(), ".parquet") {
				found = true
				return io.EOF
			}
			return nil
		})
		if found {
			return true
		}
	}
	return false
}

func (i *Ingester) partitionFileExists(kind, device string, utcDay int64) bool {
	date := time.Unix(utcDay*86400, 0).UTC().Format("2006-01-02")
	deviceSeg := ""
	if device != "" {
		deviceSeg = url.PathEscape(device)
	}
	p := filepath.Join(i.dataDir, "parquet", kind, "device_id="+deviceSeg, "utc_day="+date, "data.parquet")
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// hasDeviceDayPartition reports whether the merged Parquet files still exist
// for the specific (device, utc_day) bucket described by onehzRows/rrRows.
func (i *Ingester) hasDeviceDayPartition(device string, utcDay, onehzRows, rrRows int64) bool {
	onehz := i.partitionFileExists("onehz", device, utcDay)
	rr := i.partitionFileExists("rr", device, utcDay)
	if onehzRows == 0 && rrRows == 0 {
		return onehz || rr
	}
	if onehzRows > 0 && !onehz {
		return false
	}
	if rrRows > 0 && !rr {
		return false
	}
	return true
}

func (i *Ingester) writeSnapshot(src io.Reader, dst string, compressed bool) error {
	if _, err := os.Stat(dst); err == nil {
		return nil
	}
	f, err := os.CreateTemp(filepath.Dir(dst), ".snapshot-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	var writeErr error
	if compressed {
		_, writeErr = io.Copy(f, src)
	} else {
		zw := gzip.NewWriter(f)
		if _, err := io.Copy(zw, src); err != nil {
			writeErr = err
		}
		if cerr := zw.Close(); writeErr == nil {
			writeErr = cerr
		}
	}
	if cerr := f.Close(); writeErr == nil {
		writeErr = cerr
	}
	if writeErr != nil {
		os.Remove(tmp)
		return writeErr
	}
	if err := os.Rename(tmp, dst); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

const maxStagedSQLiteBytes = int64(4) << 30

func (i *Ingester) stageDatabase(src io.Reader, compressed bool) (string, error) {
	dir := filepath.Join(i.dataDir, "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	f, err := os.CreateTemp(dir, "ingest-*.db")
	if err != nil {
		return "", err
	}
	path := f.Name()
	cleanup := func() {
		f.Close()
		os.Remove(path)
	}
	if err := f.Chmod(0o600); err != nil {
		cleanup()
		return "", err
	}
	if compressed {
		zr, err := gzip.NewReader(src)
		if err != nil {
			cleanup()
			return "", invalidf("invalid gzip stream: %v", err)
		}
		copyErr := copyBounded(f, zr, maxStagedSQLiteBytes, "decompressed", true)
		closeErr := zr.Close()
		if copyErr != nil {
			cleanup()
			return "", copyErr
		}
		if closeErr != nil {
			cleanup()
			return "", invalidf("invalid gzip stream: %v", closeErr)
		}
	} else {
		if err := copyBounded(f, src, maxStagedSQLiteBytes, "SQLite", false); err != nil {
			cleanup()
			return "", err
		}
	}
	if err := f.Close(); err != nil {
		os.Remove(path)
		return "", err
	}
	return path, nil
}

func copyBounded(dst io.Writer, r io.Reader, max int64, label string, gzipInput bool) error {
	buf := make([]byte, 64*1024)
	var total int64
	for {
		n, rerr := r.Read(buf)
		if n > 0 {
			total += int64(n)
			if total > max {
				return invalidf("%s database exceeds the 4 GiB limit", label)
			}
			if _, werr := dst.Write(buf[:n]); werr != nil {
				return fmt.Errorf("write staged database: %w", werr)
			}
		}
		if rerr == io.EOF {
			return nil
		}
		if rerr != nil {
			if gzipInput {
				return invalidf("invalid gzip stream: %v", rerr)
			}
			return fmt.Errorf("read staged database: %w", rerr)
		}
	}
}

func readUserVersion(path string) (int64, error) {
	db, err := openReadOnly(path)
	if err != nil {
		return 0, err
	}
	defer db.Close()
	var v int64
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&v); err != nil {
		return 0, err
	}
	// A SQLite file without the magic still opens as an empty DB; require at
	// least one known table so a random file is rejected.
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='table'`).Scan(&n); err != nil {
		return 0, err
	}
	if n == 0 {
		return 0, fmt.Errorf("no tables")
	}
	return v, nil
}

func openReadOnly(path string) (*sql.DB, error) {
	dsn := "file:" + path + "?mode=ro&immutable=1"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

// --- schema introspection ---

type tableSchema struct {
	Columns map[string]bool
	Order   []string
}

func tableExists(ctx context.Context, db *sql.DB, name string) (bool, error) {
	var n int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type IN ('table','view') AND name=?`, name).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

func introspect(ctx context.Context, db *sql.DB, name string) (*tableSchema, error) {
	rows, err := db.QueryContext(ctx, `PRAGMA table_xinfo(`+quoteIdent(name)+`)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols := map[string]bool{}
	var order []string
	scanCols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		vals := make([]any, len(scanCols))
		ptrs := make([]any, len(scanCols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		// cid, name, type, notnull, dflt_value, pk, hidden
		if len(vals) < 7 {
			continue
		}
		if hidden, ok := asInt64(vals[6]); ok && hidden != 0 {
			continue
		}
		colName, _ := vals[1].(string)
		if colName == "" {
			continue
		}
		cols[colName] = true
		order = append(order, colName)
	}
	return &tableSchema{Columns: cols, Order: order}, nil
}

func quoteIdent(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
}

// scanTable reads every row of table, projecting wanted columns that exist.
// The callback receives name -> value; absent columns are omitted.
func scanTable(ctx context.Context, db *sql.DB, table string, wanted []string, fn func(map[string]any) error) (int, error) {
	exists, err := tableExists(ctx, db, table)
	if err != nil || !exists {
		return 0, err
	}
	schema, err := introspect(ctx, db, table)
	if err != nil {
		return 0, err
	}
	cols := make([]string, 0, len(wanted))
	for _, w := range wanted {
		if schema.Columns[w] {
			cols = append(cols, w)
		}
	}
	if len(cols) == 0 {
		return 0, nil
	}
	quoted := make([]string, len(cols))
	for i, c := range cols {
		quoted[i] = quoteIdent(c)
	}
	q := `SELECT ` + strings.Join(quoted, ",") + ` FROM ` + quoteIdent(table)
	rows, err := db.QueryContext(ctx, q)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return n, err
		}
		row := make(map[string]any, len(cols))
		for i, c := range cols {
			row[c] = normalizeSQLite(vals[i])
		}
		if err := fn(row); err != nil {
			return n, err
		}
		n++
	}
	return n, rows.Err()
}

func normalizeSQLite(v any) any {
	switch x := v.(type) {
	case []byte:
		return append([]byte(nil), x...)
	case time.Time:
		return x.UTC().Format(time.RFC3339Nano)
	default:
		return x
	}
}

// --- the pipeline ---

func (i *Ingester) ingestDB(ctx context.Context, dbPath, snapshotID string) (model.UploadStats, error) {
	var stats model.UploadStats
	db, err := openReadOnly(dbPath)
	if err != nil {
		return stats, err
	}
	defer db.Close()

	onehzParts := map[analytics.PartitionKey][]analytics.OneHzRow{}
	rrParts := map[analytics.PartitionKey][]analytics.RRRow{}
	onehzSeen := map[string]bool{}
	rrSeen := map[string]bool{}
	archiveDays := map[int64]bool{}

	addOneHz := func(r analytics.OneHzRow) {
		key := r.DeviceID + "\x00" + fmt.Sprint(r.TsMs)
		if onehzSeen[key] {
			return
		}
		onehzSeen[key] = true
		k := analytics.PartitionKey{DeviceID: r.DeviceID, UTCDay: r.UTCDay, Date: time.Unix(r.UTCDay*86400, 0).UTC().Format("2006-01-02")}
		onehzParts[k] = append(onehzParts[k], r)
	}
	addRR := func(r analytics.RRRow) {
		key := r.DeviceID + "\x00" + fmt.Sprint(r.TsMs) + "\x00" + fmt.Sprint(r.BeatIndex)
		if rrSeen[key] {
			return
		}
		rrSeen[key] = true
		k := analytics.PartitionKey{DeviceID: r.DeviceID, UTCDay: r.UTCDay, Date: time.Unix(r.UTCDay*86400, 0).UTC().Format("2006-01-02")}
		rrParts[k] = append(rrParts[k], r)
	}

	// 1. decoded_onehz + decoded_rr (live rows win).
	if err := i.ingestDecodedOneHz(ctx, db, addOneHz); err != nil {
		return stats, err
	}
	if err := i.ingestDecodedRR(ctx, db, addRR); err != nil {
		return stats, err
	}

	// 2. substrate_archive -> decode, verify, merge, quarantine bad buckets.
	decoded, quarantined, archiveOneHzDays, err := i.ingestArchive(ctx, db, snapshotID, addOneHz, addRR)
	if err != nil {
		return stats, err
	}
	stats.ArchiveBucketsDecoded = decoded
	stats.QuarantinedBuckets = quarantined
	for d := range archiveOneHzDays {
		archiveDays[d] = true
	}

	// 3. write Parquet and release the buffered raw rows immediately.
	nOneHz, err := i.engine.WriteOneHzPartitions(ctx, onehzParts)
	onehzParts = nil
	onehzSeen = nil
	if err != nil {
		return stats, fmt.Errorf("write onehz parquet: %w", err)
	}
	nRR, err := i.engine.WriteRRPartitions(ctx, rrParts)
	rrParts = nil
	rrSeen = nil
	if err != nil {
		return stats, fmt.Errorf("write rr parquet: %w", err)
	}
	stats.OneHzRows = nOneHz
	stats.RRRows = nRR

	// 4. metadata tables.
	days, err := i.ingestDayResults(ctx, db)
	if err != nil {
		return stats, err
	}
	stats.DaysUpserted = days
	if err := i.ingestMetricSeries(ctx, db); err != nil {
		return stats, err
	}
	if err := i.ingestMetricVersions(ctx, db); err != nil {
		return stats, err
	}
	sessions, err := i.ingestSessions(ctx, db)
	if err != nil {
		return stats, err
	}
	stats.SessionsUpserted = sessions
	if err := i.ingestBaselines(ctx, db); err != nil {
		return stats, err
	}
	if err := i.ingestBattery(ctx, db); err != nil {
		return stats, err
	}
	if err := i.ingestBandEvents(ctx, db); err != nil {
		return stats, err
	}
	if err := i.ingestRawFrames(ctx, db); err != nil {
		return stats, err
	}
	if err := i.ingestDevices(ctx, db); err != nil {
		return stats, err
	}
	if err := i.ingestDomainTables(ctx, db, snapshotID); err != nil {
		return stats, err
	}

	// 5. refresh raw-day source flags using the Parquet truth.
	i.refreshRawDaysWith(ctx, archiveDays)
	return stats, nil
}

func (i *Ingester) ingestDecodedOneHz(ctx context.Context, db *sql.DB, add func(analytics.OneHzRow)) error {
	wanted := []string{
		"device_id", "ts_ms", "rec_ts", "counter", "hr", "ax", "ay", "az", "spo2_red_raw",
		"spo2_ir_raw", "skin_temp_raw", "step_count", "step_cadence", "activity_class",
		"skin_temp_c", "on_wrist", "hr_valid", "hr_alt", "ambient_raw", "device_family",
		"source", "temp_ch2_c", "temp_ch3_c", "signal_quality_logvar", "dyn_accel_g",
		"ts_subsec", "band_sleep_state", "dev_rmssd_ms", "dev_resp_brpm",
	}
	_, err := scanTable(ctx, db, "decoded_onehz", wanted, func(m map[string]any) error {
		ts, ok := asInt64(m["ts_ms"])
		if !ok {
			return nil
		}
		rec, ok := asInt64(m["rec_ts"])
		if !ok {
			rec = ts / 1000
		}
		device := asString(m["device_id"])
		r := analytics.OneHzRow{
			DeviceID: device, TsMs: ts, RecTs: rec,
			Counter: asIntPtr(m["counter"]), Hr: asIntPtr(m["hr"]),
			Ax: asFloatPtr(m["ax"]), Ay: asFloatPtr(m["ay"]), Az: asFloatPtr(m["az"]),
			Spo2RedRaw: asIntPtr(m["spo2_red_raw"]), Spo2IrRaw: asIntPtr(m["spo2_ir_raw"]),
			SkinTempRaw: asIntPtr(m["skin_temp_raw"]), StepCount: asIntPtr(m["step_count"]),
			StepCadence: asIntPtr(m["step_cadence"]), ActivityClass: asIntPtr(m["activity_class"]),
			SkinTempC: asFloatPtr(m["skin_temp_c"]), OnWrist: asIntPtr(m["on_wrist"]),
			HrValid: asIntPtr(m["hr_valid"]), HrAlt: asIntPtr(m["hr_alt"]),
			AmbientRaw: asIntPtr(m["ambient_raw"]), DeviceFamily: asString(m["device_family"]),
			Source: asString(m["source"]), TempCh2C: asFloatPtr(m["temp_ch2_c"]),
			TempCh3C: asFloatPtr(m["temp_ch3_c"]), SignalQualityLogvar: asFloatPtr(m["signal_quality_logvar"]),
			DynAccelG: asFloatPtr(m["dyn_accel_g"]), TsSubsec: asIntPtr(m["ts_subsec"]),
			BandSleepState: asIntPtr(m["band_sleep_state"]), DevRmssdMs: asFloatPtr(m["dev_rmssd_ms"]),
			DevRespBrpm: asFloatPtr(m["dev_resp_brpm"]),
		}
		r.UTCDay = ts / 86400000
		add(r)
		return nil
	})
	return err
}

func (i *Ingester) ingestDecodedRR(ctx context.Context, db *sql.DB, add func(analytics.RRRow)) error {
	wanted := []string{"device_id", "ts_ms", "rec_ts", "beat_index", "rr_ts_ms", "rr_ms", "device_family", "source", "beat_ts_ms"}
	_, err := scanTable(ctx, db, "decoded_rr", wanted, func(m map[string]any) error {
		ts, ok := asInt64(m["ts_ms"])
		if !ok {
			return nil
		}
		rec, ok := asInt64(m["rec_ts"])
		if !ok {
			rec = ts / 1000
		}
		beat, ok := asInt64(m["beat_index"])
		if !ok {
			beat = 0
		}
		r := analytics.RRRow{
			DeviceID: asString(m["device_id"]), TsMs: ts, RecTs: rec, BeatIndex: beat,
			RRTSMs: asIntPtr(m["rr_ts_ms"]), RRMs: asIntPtr(m["rr_ms"]),
			DeviceFamily: asString(m["device_family"]), Source: asString(m["source"]),
			BeatTSMs: asIntPtr(m["beat_ts_ms"]),
		}
		r.UTCDay = ts / 86400000
		add(r)
		return nil
	})
	return err
}

func (i *Ingester) ingestArchive(ctx context.Context, db *sql.DB, snapshotID string, addOneHz func(analytics.OneHzRow), addRR func(analytics.RRRow)) (int, int, map[int64]bool, error) {
	archiveDays := map[int64]bool{}
	wanted := []string{"device_id", "utc_day", "codec", "from_ts", "to_ts", "onehz_rows", "rr_rows", "fingerprint", "blob"}
	decoded, quarantined := 0, 0
	recordQuarantine := func(device string, utcDay int64, fp uint64, rows int, errMsg string) error {
		if err := i.store.AddQuarantine(ctx, snapshotID, device, utcDay, fp, rows, errMsg); err != nil {
			log.Printf("ingest: record quarantine for %s day %d: %v", device, utcDay, err)
			return fmt.Errorf("record quarantine: %w", err)
		}
		return nil
	}
	_, err := scanTable(ctx, db, "substrate_archive", wanted, func(m map[string]any) error {
		device := asString(m["device_id"])
		utcDay, ok := asInt64(m["utc_day"])
		if !ok {
			return nil
		}
		fp, _ := asInt64(m["fingerprint"])
		onehzCount := int64Or(m["onehz_rows"], 0)
		rrCount := int64Or(m["rr_rows"], 0)
		if known, ok := i.store.ArchiveBucketFingerprint(ctx, device, utcDay); ok && known == uint64(fp) &&
			i.hasDeviceDayPartition(device, utcDay, onehzCount, rrCount) {
			return nil // unchanged bucket and the merged Parquet is still present
		}
		codecID, _ := asInt64(m["codec"])
		blob, _ := m["blob"].([]byte)
		bucket, err := codec.DecodeOSA1(blob, int(codecID))
		if err != nil {
			quarantined++
			if qerr := recordQuarantine(device, utcDay, uint64(fp), int(onehzCount+rrCount), err.Error()); qerr != nil {
				return qerr
			}
			return nil
		}
		if codec.Fingerprint(bucket) != uint64(fp) {
			quarantined++
			if qerr := recordQuarantine(device, utcDay, uint64(fp), bucket.OneHz.RowCount+bucket.RR.RowCount, "fingerprint mismatch"); qerr != nil {
				return qerr
			}
			return nil
		}
		date := time.Unix(utcDay*86400, 0).UTC().Format("2006-01-02")
		_ = date
		for row := 0; row < bucket.OneHz.RowCount; row++ {
			get := func(name string) any { return bucket.OneHz.ValueAt(name, row) }
			ts, ok := asInt64(get("ts_ms"))
			if !ok {
				continue
			}
			rec, ok := asInt64(get("rec_ts"))
			if !ok {
				rec = ts / 1000
			}
			r := analytics.OneHzRow{
				DeviceID: deviceOr(get("device_id"), device), TsMs: ts, RecTs: rec,
				Counter: asIntPtr(get("counter")), Hr: asIntPtr(get("hr")),
				Ax: asFloatPtr(get("ax")), Ay: asFloatPtr(get("ay")), Az: asFloatPtr(get("az")),
				Spo2RedRaw: asIntPtr(get("spo2_red_raw")), Spo2IrRaw: asIntPtr(get("spo2_ir_raw")),
				SkinTempRaw: asIntPtr(get("skin_temp_raw")), StepCount: asIntPtr(get("step_count")),
				StepCadence: asIntPtr(get("step_cadence")), ActivityClass: asIntPtr(get("activity_class")),
				SkinTempC: asFloatPtr(get("skin_temp_c")), OnWrist: asIntPtr(get("on_wrist")),
				HrValid: asIntPtr(get("hr_valid")), HrAlt: asIntPtr(get("hr_alt")),
				AmbientRaw: asIntPtr(get("ambient_raw")), DeviceFamily: asString(get("device_family")),
				Source: asString(get("source")), TempCh2C: asFloatPtr(get("temp_ch2_c")),
				TempCh3C: asFloatPtr(get("temp_ch3_c")), SignalQualityLogvar: asFloatPtr(get("signal_quality_logvar")),
				DynAccelG: asFloatPtr(get("dyn_accel_g")), TsSubsec: asIntPtr(get("ts_subsec")),
				BandSleepState: asIntPtr(get("band_sleep_state")), DevRmssdMs: asFloatPtr(get("dev_rmssd_ms")),
				DevRespBrpm: asFloatPtr(get("dev_resp_brpm")), UTCDay: utcDay,
			}
			addOneHz(r)
		}
		for row := 0; row < bucket.RR.RowCount; row++ {
			get := func(name string) any { return bucket.RR.ValueAt(name, row) }
			ts, ok := asInt64(get("ts_ms"))
			if !ok {
				continue
			}
			rec, ok := asInt64(get("rec_ts"))
			if !ok {
				rec = ts / 1000
			}
			beat, ok := asInt64(get("beat_index"))
			if !ok {
				beat = 0
			}
			addRR(analytics.RRRow{
				DeviceID: deviceOr(get("device_id"), device), TsMs: ts, RecTs: rec, BeatIndex: beat,
				RRTSMs: asIntPtr(get("rr_ts_ms")), RRMs: asIntPtr(get("rr_ms")),
				DeviceFamily: asString(get("device_family")), Source: asString(get("source")),
				BeatTSMs: asIntPtr(get("beat_ts_ms")), UTCDay: utcDay,
			})
		}
		decoded++
		archiveDays[utcDay] = true
		if err := i.store.SaveArchiveBucket(ctx, snapshotID, device, utcDay, uint64(fp), int(codecID), bucket.OneHz.RowCount, bucket.RR.RowCount,
			int64Ptr(int64Or(m["from_ts"], 0)), int64Ptr(int64Or(m["to_ts"], 0))); err != nil {
			log.Printf("ingest: save archive bucket %s day %d: %v", device, utcDay, err)
			return fmt.Errorf("save archive bucket: %w", err)
		}
		return nil
	})
	return decoded, quarantined, archiveDays, err
}

func (i *Ingester) ingestDayResults(ctx context.Context, db *sql.DB) (int, error) {
	wanted := []string{"day_id", "algo_version", "payload_json", "window_json", "computed_at", "finalized", "skipped", "partial", "imported", "rhr", "rmssd", "readiness", "source"}
	n := 0
	_, err := scanTable(ctx, db, "day_result", wanted, func(m map[string]any) error {
		date := asString(m["day_id"])
		if date == "" {
			return nil
		}
		algo, _ := asInt64(m["algo_version"])
		payload := asString(m["payload_json"])
		window := asString(m["window_json"])
		if window == "" {
			window = "{}"
		}
		deviceFamily := ""
		if payload != "" {
			if p, err := codec.DecodeJSON([]byte(payload)); err == nil {
				if pm, ok := p.(map[string]any); ok {
					if df, ok := pm["device_family"].(string); ok {
						deviceFamily = df
					}
				}
			}
		}
		imported := boolVal(m["imported"])
		source := asString(m["source"])
		if source == "" {
			if imported {
				source = "whoop_export"
			} else {
				source = "band"
			}
		}
		err := i.store.UpsertDayResult(ctx, date, algo, payload, window, int64Or(m["computed_at"], 0),
			boolVal(m["finalized"]), boolVal(m["skipped"]), boolVal(m["partial"]), imported,
			asFloatPtr(m["rhr"]), asFloatPtr(m["rmssd"]), asFloatPtr(m["readiness"]), source, deviceFamily)
		if err == nil {
			n++
		}
		return err
	})
	return n, err
}

func (i *Ingester) ingestMetricSeries(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "metric_series", []string{"date", "key", "value"}, func(m map[string]any) error {
		date := asString(m["date"])
		key := asString(m["key"])
		if date == "" || key == "" {
			return nil
		}
		return i.store.UpsertMetric(ctx, date, key, asFloatPtr(m["value"]))
	})
	return err
}

func (i *Ingester) ingestMetricVersions(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "metric_series_version", []string{"date", "algo_version", "source", "device_family", "coverage_devices", "priority_hash"}, func(m map[string]any) error {
		date := asString(m["date"])
		if date == "" {
			return nil
		}
		return i.store.UpsertMetricVersion(ctx, date, asIntPtr(m["algo_version"]), asString(m["source"]), asString(m["device_family"]), asString(m["coverage_devices"]), asString(m["priority_hash"]))
	})
	return err
}

func (i *Ingester) ingestSessions(ctx context.Context, db *sql.DB) (int, error) {
	wanted := []string{"id", "start_ts", "end_ts", "type", "status", "calories", "strain", "max_hr", "duration_min", "zone_min_json", "steps", "cadence_spm", "hrr_bpm", "source", "private", "device_family", "created_at", "avg_hr", "vo2max_estimate", "end_ts_fabricated", "rpe"}
	n := 0
	_, err := scanTable(ctx, db, "sessions", wanted, func(m map[string]any) error {
		start, ok := asInt64(m["start_ts"])
		if !ok {
			return nil
		}
		id := asString(m["id"])
		typ := asString(m["type"])
		if id == "" {
			id = fmt.Sprintf("session_%d_%s", start, typ)
		}
		status := asString(m["status"])
		if status == "" {
			status = "manual"
		}
		source := asString(m["source"])
		if source == "" {
			source = "manual"
		}
		x := model.Session{
			ID: id, StartTs: start, EndTs: asIntPtr(m["end_ts"]), Type: typ, Status: status,
			DurationMin: asFloatPtr(m["duration_min"]), Strain: asFloatPtr(m["strain"]),
			Calories: asFloatPtr(m["calories"]), MaxHr: asFloatPtr(m["max_hr"]),
			AvgHr: asFloatPtr(m["avg_hr"]), Source: source, DeviceFamily: asString(m["device_family"]),
			ZoneMinJSON: asString(m["zone_min_json"]), Steps: asIntPtr(m["steps"]),
			CadenceSpm: asIntPtr(m["cadence_spm"]),
			HRR:        asFloatPtr(m["hrr_bpm"]), Private: boolVal(m["private"]), CreatedAt: int64Or(m["created_at"], 0),
			VO2MaxEstimate: asFloatPtr(m["vo2max_estimate"]), EndFabricated: boolVal(m["end_ts_fabricated"]),
			RPE: asFloatPtr(m["rpe"]),
		}
		if err := i.store.UpsertSession(ctx, x); err != nil {
			return err
		}
		n++
		return nil
	})
	return n, err
}

func (i *Ingester) ingestBaselines(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "baselines", []string{"key", "payload_json", "updated_at"}, func(m map[string]any) error {
		key := asString(m["key"])
		if key == "" {
			return nil
		}
		return i.store.UpsertBaseline(ctx, key, asString(m["payload_json"]), int64Or(m["updated_at"], 0))
	})
	return err
}

func (i *Ingester) ingestBattery(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "band_battery", []string{"device_id", "ts", "battery_pct", "charging", "wrist_on", "millivolts", "charge_units", "source"}, func(m map[string]any) error {
		ts, ok := asInt64(m["ts"])
		if !ok {
			return nil
		}
		source := asString(m["source"])
		if source == "" {
			source = "unknown"
		}
		return i.store.UpsertBattery(ctx, asString(m["device_id"]), ts, asFloatPtr(m["battery_pct"]), asIntPtr(m["charging"]), asIntPtr(m["wrist_on"]), asIntPtr(m["millivolts"]), asIntPtr(m["charge_units"]), source)
	})
	return err
}

func (i *Ingester) ingestBandEvents(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "band_events", []string{"device_id", "hex", "event_id", "name", "ts", "payload_json", "captured_at"}, func(m map[string]any) error {
		ts, ok := asInt64(m["ts"])
		if !ok {
			return nil
		}
		return i.store.UpsertBandEvent(ctx, asString(m["device_id"]), asString(m["hex"]), int64Or(m["event_id"], 0), asString(m["name"]), ts, asString(m["payload_json"]), int64Or(m["captured_at"], 0))
	})
	return err
}

func (i *Ingester) ingestRawFrames(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "raw_archive_frames", []string{"device_id", "hash", "counter", "packet_type", "rec_ts", "captured_at", "reason", "hex", "frame"}, func(m map[string]any) error {
		hash, _ := m["hash"].([]byte)
		if len(hash) == 0 {
			return nil
		}
		frame, _ := m["frame"].([]byte)
		return i.store.UpsertRawFrame(ctx, asString(m["device_id"]), hash, asIntPtr(m["counter"]), asIntPtr(m["packet_type"]), asIntPtr(m["rec_ts"]), int64Or(m["captured_at"], 0), asString(m["reason"]), asString(m["hex"]), frame)
	})
	return err
}

func (i *Ingester) ingestDevices(ctx context.Context, db *sql.DB) error {
	_, err := scanTable(ctx, db, "device", []string{"id", "adapter_id", "remote_id", "label", "tier", "first_seen", "last_seen", "role", "wearing", "wearing_set_ts", "battery_pct", "battery_ts"}, func(m map[string]any) error {
		role := asString(m["role"])
		if role == "" {
			role = "paired"
		}
		wearing := int64Or(m["wearing"], 1)
		return i.store.UpsertDevice(ctx, asString(m["id"]), asString(m["adapter_id"]), asString(m["remote_id"]), asString(m["label"]), asString(m["tier"]),
			int64Or(m["first_seen"], 0), int64Or(m["last_seen"], 0), role, wearing,
			asIntPtr(m["wearing_set_ts"]), asIntPtr(m["battery_pct"]), asIntPtr(m["battery_ts"]))
	})
	return err
}

var domainTables = []string{"journal", "journal_metric", "food_entry", "med_dose", "lab_result", "workout_route", "ecg_reading"}

func (i *Ingester) ingestDomainTables(ctx context.Context, db *sql.DB, snapshotID string) error {
	for _, table := range domainTables {
		exists, err := tableExists(ctx, db, table)
		if err != nil || !exists {
			continue
		}
		schema, err := introspect(ctx, db, table)
		if err != nil || len(schema.Columns) == 0 {
			continue
		}
		quoted := make([]string, len(schema.Order))
		for n, c := range schema.Order {
			quoted[n] = quoteIdent(c)
		}
		rows, err := db.QueryContext(ctx, `SELECT `+strings.Join(quoted, ",")+` FROM `+quoteIdent(table)+` LIMIT 200000`)
		if err != nil {
			continue // optional table shape we cannot read; never fail the snapshot
		}
		for rows.Next() {
			vals := make([]any, len(schema.Order))
			ptrs := make([]any, len(vals))
			for n := range vals {
				ptrs[n] = &vals[n]
			}
			if err := rows.Scan(ptrs...); err != nil {
				break
			}
			obj := make(map[string]any, len(vals))
			for n, c := range schema.Order {
				obj[c] = jsonSafe(normalizeSQLite(vals[n]))
			}
			payload, err := json.Marshal(obj)
			if err != nil {
				continue
			}
			key := domainRowKey(table, obj, payload)
			_ = i.store.UpsertDomainRow(ctx, table, key, snapshotID, string(payload))
		}
		rows.Close()
	}
	return nil
}

func domainRowKey(table string, obj map[string]any, payload []byte) string {
	for _, k := range []string{"id", "uuid", "key"} {
		if v, ok := obj[k]; ok && v != nil {
			return fmt.Sprint(v)
		}
	}
	sum := sha256.Sum256(payload)
	return table + "-" + hex.EncodeToString(sum[:8])
}

func jsonSafe(v any) any {
	switch x := v.(type) {
	case []byte:
		return hex.EncodeToString(x)
	default:
		return x
	}
}

func (i *Ingester) rawRowCounts(ctx context.Context) (int64, int64) {
	onehz, rr, _, _, _, err := i.engine.Counts(ctx)
	if err != nil {
		return 0, 0
	}
	return onehz, rr
}

func (i *Ingester) seamDates(ctx context.Context) map[string]bool {
	out := map[string]bool{}
	days, err := i.store.LoadDayPoints(ctx)
	if err != nil {
		return out
	}
	for _, d := range provenanceSeams(days) {
		out[d] = true
	}
	return out
}

func provenanceSeams(days []model.DayPoint) []string {
	out := []string{}
	for idx := 1; idx < len(days); idx++ {
		prev, cur := days[idx-1], days[idx]
		if prev.Source != cur.Source || prev.AlgoVersion != cur.AlgoVersion {
			out = append(out, cur.Date)
		}
	}
	return out
}

func (i *Ingester) computeUploadDiff(ctx context.Context, prevSnapID string, preDays map[string]bool, preSessions int, preOneHz, preRR int64, preSeams map[string]bool, stats model.UploadStats) model.UploadDiff {
	postDays := i.store.ExistingDaySet(ctx)
	newDays := 0
	minDate, maxDate := "", ""
	for day := range postDays {
		if preDays[day] {
			continue
		}
		newDays++
		if minDate == "" || day < minDate {
			minDate = day
		}
		if maxDate == "" || day > maxDate {
			maxDate = day
		}
	}
	updatedDays := stats.DaysUpserted - newDays
	if updatedDays < 0 {
		updatedDays = 0
	}
	postSessions := i.store.SessionCount(ctx)
	newSessions := postSessions - preSessions
	if newSessions < 0 {
		newSessions = 0
	}
	postOneHz, postRR := i.rawRowCounts(ctx)
	newOneHz := postOneHz - preOneHz
	if newOneHz < 0 {
		newOneHz = 0
	}
	newRR := postRR - preRR
	if newRR < 0 {
		newRR = 0
	}
	postSeams := i.seamDates(ctx)
	newSeams := []string{}
	for seam := range postSeams {
		if !preSeams[seam] {
			newSeams = append(newSeams, seam)
		}
	}
	sort.Strings(newSeams)
	return model.UploadDiff{
		PreviousSnapshotID: prevSnapID,
		NewDays:            newDays,
		UpdatedDays:        updatedDays,
		NewDaysMin:         minDate,
		NewDaysMax:         maxDate,
		NewSessions:        newSessions,
		NewOneHzRows:       newOneHz,
		NewRRRows:          newRR,
		NewSeams:           newSeams,
		TotalDaysAfter:     len(postDays),
		TotalSessionsAfter: postSessions,
	}
}

func (i *Ingester) refreshRawDays(ctx context.Context) {
	i.refreshRawDaysWith(ctx, nil)
}

func (i *Ingester) refreshRawDaysWith(ctx context.Context, archiveDays map[int64]bool) {
	rr, err := i.engine.RawRanges(ctx, i.store)
	if err != nil {
		return
	}
	for _, d := range rr.AvailableDays {
		if err := i.store.UpsertRawDay(ctx, d.UTCDay, d.OneHzRows, d.RRRows, archiveDays[d.UTCDay]); err != nil {
			log.Printf("ingest: upsert raw day %d: %v", d.UTCDay, err)
		}
	}
}

// --- conversion helpers ---

func asInt64(v any) (int64, bool) {
	switch x := v.(type) {
	case int64:
		return x, true
	case int:
		return int64(x), true
	case int32:
		return int64(x), true
	case int16:
		return int64(x), true
	case uint64:
		return int64(x), true
	case float64:
		return int64(x), true
	}
	return 0, false
}

func asIntPtr(v any) *int64 {
	if x, ok := asInt64(v); ok {
		return &x
	}
	return nil
}

func asFloatPtr(v any) *float64 {
	switch x := v.(type) {
	case float64:
		return &x
	case float32:
		f := float64(x)
		return &f
	case int64:
		f := float64(x)
		return &f
	case int:
		f := float64(x)
		return &f
	}
	return nil
}

func asString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case []byte:
		return string(x)
	case nil:
		return ""
	default:
		return fmt.Sprint(x)
	}
}

func boolVal(v any) bool {
	switch x := v.(type) {
	case bool:
		return x
	case int64:
		return x != 0
	case int:
		return x != 0
	case float64:
		return x != 0
	}
	return false
}

func int64Or(v any, def int64) int64 {
	if x, ok := asInt64(v); ok {
		return x
	}
	return def
}

func int64Ptr(v int64) *int64 { return &v }

func deviceOr(v any, def string) string {
	s := asString(v)
	if s == "" {
		return def
	}
	return s
}

func newID() string {
	var b [16]byte
	now := time.Now().UnixNano()
	for i := 0; i < 8; i++ {
		b[i] = byte(now >> (8 * i))
	}
	h := sha256.Sum256(b[:])
	return hex.EncodeToString(h[:16])
}

// InboxFiles lists candidate .db/.db.gz files in the inbox, oldest first.
func (i *Ingester) InboxFiles() ([]string, error) {
	entries, err := os.ReadDir(i.InboxPath())
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	type file struct {
		path string
		mod  time.Time
	}
	var files []file
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := strings.ToLower(e.Name())
		if !strings.HasSuffix(name, ".db") && !strings.HasSuffix(name, ".db.gz") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		files = append(files, file{filepath.Join(i.InboxPath(), e.Name()), info.ModTime()})
	}
	sort.Slice(files, func(a, b int) bool { return files[a].mod.Before(files[b].mod) })
	out := make([]string, len(files))
	for n, f := range files {
		out[n] = f.path
	}
	return out, nil
}
