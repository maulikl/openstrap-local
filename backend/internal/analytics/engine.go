// Package analytics is the embedded DuckDB layer: it writes zstd Parquet
// partitions, exposes ergonomic read-only views for the SQL Workbench, and
// answers the raw-telemetry queries.
package analytics

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"openstrap-local/internal/sqlguard"
	"openstrap-local/internal/store"
)

// Engine owns the single in-memory DuckDB instance.
type Engine struct {
	mu      sync.Mutex
	db      *sql.DB
	dataDir string
	ready   bool
}

// Open initialises DuckDB with a 1.5 GB / 4 thread cap.
func Open(dataDir string) (*Engine, error) {
	for _, d := range []string{
		filepath.Join(dataDir, "parquet", "onehz"),
		filepath.Join(dataDir, "parquet", "rr"),
		filepath.Join(dataDir, "parquet", "rollups", "one_min"),
		filepath.Join(dataDir, "tmp"),
	} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("duckdb", ":memory:")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	e := &Engine{db: db, dataDir: dataDir}
	// Never probe or download extensions automatically: the Workbench must be
	// able to read only the local Parquet views created below.
	for _, q := range []string{
		`SET autoinstall_known_extensions=false`,
		`SET autoload_known_extensions=false`,
	} {
		if _, err := db.Exec(q); err != nil {
			log.Printf("duckdb: setting %q not applied: %v", q, err)
		}
	}
	if _, err := db.Exec(`SET memory_limit='1.5GB'`); err != nil {
		db.Close()
		return nil, err
	}
	if _, err := db.Exec(`SET threads=4`); err != nil {
		db.Close()
		return nil, err
	}
	if _, err := db.Exec(`SET preserve_insertion_order=false`); err != nil {
		db.Close()
		return nil, err
	}
	if err := e.createStaging(); err != nil {
		db.Close()
		return nil, err
	}
	if err := e.RefreshViews(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	e.ready = true
	return e, nil
}

// Close releases DuckDB.
func (e *Engine) Close() error { return e.db.Close() }

// Ready reports whether the engine is initialised.
func (e *Engine) Ready() bool { return e != nil && e.ready }

// DataDir returns the data directory.
func (e *Engine) DataDir() string { return e.dataDir }

func (e *Engine) createStaging() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS onehz_empty (
			device_id TEXT, ts_ms BIGINT, rec_ts BIGINT, counter BIGINT, hr INTEGER,
			ax DOUBLE, ay DOUBLE, az DOUBLE, spo2_red_raw INTEGER, spo2_ir_raw INTEGER,
			skin_temp_raw INTEGER, step_count INTEGER, step_cadence INTEGER, activity_class INTEGER,
			skin_temp_c DOUBLE, on_wrist INTEGER, hr_valid INTEGER, hr_alt INTEGER, ambient_raw INTEGER,
			device_family TEXT, source TEXT, temp_ch2_c DOUBLE, temp_ch3_c DOUBLE,
			signal_quality_logvar DOUBLE, dyn_accel_g DOUBLE, ts_subsec INTEGER,
			band_sleep_state INTEGER, dev_rmssd_ms DOUBLE, dev_resp_brpm DOUBLE, utc_day INTEGER)`,
		`CREATE TABLE IF NOT EXISTS rr_empty (
			device_id TEXT, ts_ms BIGINT, rec_ts BIGINT, beat_index INTEGER, rr_ts_ms BIGINT,
			rr_ms INTEGER, device_family TEXT, source TEXT, beat_ts_ms BIGINT, utc_day INTEGER)`,
		`CREATE TABLE IF NOT EXISTS one_min_empty (
			device_id TEXT, utc_day INTEGER, minute_ts_ms BIGINT,
			hr_min INTEGER, hr_max INTEGER, hr_mean DOUBLE, hr_count BIGINT,
			skin_temp_min DOUBLE, skin_temp_max DOUBLE, skin_temp_mean DOUBLE, skin_temp_count BIGINT,
			dyn_accel_mean DOUBLE, dyn_accel_max DOUBLE, signal_quality_mean DOUBLE,
			steps_last BIGINT, sleep_state_last INTEGER)`,
		`CREATE TABLE IF NOT EXISTS stage_onehz (
			device_id TEXT, ts_ms BIGINT, rec_ts BIGINT, counter BIGINT, hr INTEGER,
			ax DOUBLE, ay DOUBLE, az DOUBLE, spo2_red_raw INTEGER, spo2_ir_raw INTEGER,
			skin_temp_raw INTEGER, step_count INTEGER, step_cadence INTEGER, activity_class INTEGER,
			skin_temp_c DOUBLE, on_wrist INTEGER, hr_valid INTEGER, hr_alt INTEGER, ambient_raw INTEGER,
			device_family TEXT, source TEXT, temp_ch2_c DOUBLE, temp_ch3_c DOUBLE,
			signal_quality_logvar DOUBLE, dyn_accel_g DOUBLE, ts_subsec INTEGER,
			band_sleep_state INTEGER, dev_rmssd_ms DOUBLE, dev_resp_brpm DOUBLE, utc_day INTEGER)`,
		`CREATE TABLE IF NOT EXISTS stage_rr (
			device_id TEXT, ts_ms BIGINT, rec_ts BIGINT, beat_index INTEGER, rr_ts_ms BIGINT,
			rr_ms INTEGER, device_family TEXT, source TEXT, beat_ts_ms BIGINT, utc_day INTEGER)`,
		`CREATE TABLE IF NOT EXISTS stage_daily (
			date TEXT, algo_version BIGINT, source TEXT, device_family TEXT,
			imported BOOLEAN, finalized BOOLEAN, partial BOOLEAN, skipped BOOLEAN,
			readiness DOUBLE, rmssd DOUBLE, rhr DOUBLE, strain DOUBLE, tst_min DOUBLE,
			efficiency DOUBLE, resp_rate DOUBLE, spo2 DOUBLE, calories_total DOUBLE,
			rem_min DOUBLE, deep_min DOUBLE, light_min DOUBLE, stress DOUBLE, sdnn DOUBLE,
			ln_rmssd DOUBLE, skin_temp_adc DOUBLE, sleep_need_min DOUBLE)`,
		`CREATE TABLE IF NOT EXISTS stage_day_results (
			day_id TEXT, algo_version BIGINT, payload_json TEXT, window_json TEXT, computed_at BIGINT,
			finalized BOOLEAN, skipped BOOLEAN, partial BOOLEAN, imported BOOLEAN,
			rhr DOUBLE, rmssd DOUBLE, readiness DOUBLE, source TEXT, device_family TEXT)`,
		`CREATE TABLE IF NOT EXISTS stage_sessions (
			id TEXT, date TEXT, start_ts_ms BIGINT, end_ts_ms BIGINT, type TEXT, status TEXT,
			duration_min DOUBLE, strain DOUBLE, calories DOUBLE, max_hr DOUBLE, avg_hr DOUBLE,
			source TEXT, device_family TEXT)`,
		`CREATE TABLE IF NOT EXISTS stage_battery (device_id TEXT, ts_ms BIGINT, battery_pct DOUBLE, charging BIGINT, wrist_on BIGINT, source TEXT)`,
		`CREATE TABLE IF NOT EXISTS stage_events (device_id TEXT, ts_ms BIGINT, name TEXT, payload_json TEXT, event_id BIGINT)`,
		`CREATE TABLE IF NOT EXISTS stage_metric_series (date TEXT, key TEXT, value DOUBLE)`,
	}
	for _, q := range stmts {
		if _, err := e.db.Exec(q); err != nil {
			return fmt.Errorf("duckdb staging: %w", err)
		}
	}
	return nil
}

func (e *Engine) onehzFiles() []string {
	return parquetFiles(filepath.Join(e.dataDir, "parquet", "onehz"))
}
func (e *Engine) rrFiles() []string {
	return parquetFiles(filepath.Join(e.dataDir, "parquet", "rr"))
}
func (e *Engine) rollupFiles() []string {
	return parquetFiles(filepath.Join(e.dataDir, "parquet", "rollups", "one_min"))
}

func parquetFiles(dir string) []string {
	var out []string
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.HasSuffix(strings.ToLower(d.Name()), ".parquet") {
			out = append(out, path)
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func sqlString(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

// RefreshViews recreates the onehz / rr / one_min views over the current
// Parquet files (or empty placeholders).
func (e *Engine) RefreshViews(ctx context.Context) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.refreshViewsLocked(ctx)
}

func (e *Engine) refreshViewsLocked(ctx context.Context) error {
	mk := func(view, empty, dir, globSuffix string) error {
		var q string
		if len(parquetFiles(dir)) > 0 {
			glob := filepath.Join(dir, "**", "*.parquet")
			q = fmt.Sprintf(`CREATE OR REPLACE VIEW %s AS SELECT * FROM read_parquet(%s, union_by_name=true, hive_partitioning=false)`, view, sqlString(glob))
		} else {
			q = fmt.Sprintf(`CREATE OR REPLACE VIEW %s AS SELECT * FROM %s`, view, empty)
		}
		_, err := e.db.ExecContext(ctx, q)
		return err
	}
	if err := mk("onehz", "onehz_empty", filepath.Join(e.dataDir, "parquet", "onehz"), ""); err != nil {
		return err
	}
	if err := mk("rr", "rr_empty", filepath.Join(e.dataDir, "parquet", "rr"), ""); err != nil {
		return err
	}
	if err := mk("one_min", "one_min_empty", filepath.Join(e.dataDir, "parquet", "rollups", "one_min"), ""); err != nil {
		return err
	}
	return nil
}

// RefreshMeta mirrors the small meta.sqlite tables into DuckDB so the
// Workbench can join daily, session and telemetry metadata in one query.
func (e *Engine) RefreshMeta(ctx context.Context, st *store.Store) error {
	days, err := st.LoadDayPoints(ctx)
	if err != nil {
		return err
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	tx, err := e.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	clear := []string{"stage_daily", "stage_day_results", "stage_sessions", "stage_battery", "stage_events", "stage_metric_series"}
	for _, t := range clear {
		if _, err := tx.ExecContext(ctx, `DELETE FROM `+t); err != nil {
			return err
		}
	}
	// daily_metrics wide
	dailyStmt, err := tx.PrepareContext(ctx, `INSERT INTO stage_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	for _, d := range days {
		f := func(k string) any { return nullable(d.Get(k)) }
		if _, err := dailyStmt.ExecContext(ctx, d.Date, d.AlgoVersion, d.Source, d.DeviceFamily,
			d.Imported, d.Finalized, d.Partial, d.Skipped,
			f("readiness"), f("rmssd"), f("rhr"), f("strain"), f("tst_min"), f("efficiency"),
			f("resp_rate"), f("spo2"), f("calories_total"), f("rem_min"), f("deep_min"),
			f("light_min"), f("stress"), f("sdnn"), f("ln_rmssd"), f("skin_temp_adc"), f("sleep_need_min")); err != nil {
			dailyStmt.Close()
			return err
		}
	}
	dailyStmt.Close()

	if err := copyMetaRows(ctx, tx, st.DB(), `INSERT INTO stage_day_results VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		`SELECT day_id,algo_version,payload_json,window_json,computed_at,finalized,skipped,partial,imported,rhr,rmssd,readiness,source,device_family FROM day_results`); err != nil {
		return err
	}
	if err := copyMetaRows(ctx, tx, st.DB(), `INSERT INTO stage_sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		`SELECT id, date(start_ts,'unixepoch') AS date, start_ts*1000, end_ts*1000, type, status,
			duration_min, strain, calories, max_hr, avg_hr, source, device_family FROM sessions`); err != nil {
		return err
	}
	if err := copyMetaRows(ctx, tx, st.DB(), `INSERT INTO stage_battery VALUES (?,?,?,?,?,?)`,
		`SELECT device_id, ts*1000, battery_pct, charging, wrist_on, source FROM band_battery`); err != nil {
		return err
	}
	if err := copyMetaRows(ctx, tx, st.DB(), `INSERT INTO stage_events VALUES (?,?,?,?,?)`,
		`SELECT device_id, ts*1000, name, payload_json, event_id FROM band_events`); err != nil {
		return err
	}
	if err := copyMetaRows(ctx, tx, st.DB(), `INSERT INTO stage_metric_series VALUES (?,?,?)`,
		`SELECT date,key,value FROM metric_series`); err != nil {
		return err
	}
	creates := []string{
		`CREATE OR REPLACE TABLE daily_metrics AS SELECT * FROM stage_daily`,
		`CREATE OR REPLACE TABLE day_results AS SELECT * FROM stage_day_results`,
		`CREATE OR REPLACE TABLE sessions AS SELECT * FROM stage_sessions`,
		`CREATE OR REPLACE TABLE band_battery AS SELECT * FROM stage_battery`,
		`CREATE OR REPLACE TABLE band_events AS SELECT * FROM stage_events`,
		`CREATE OR REPLACE TABLE metric_series AS SELECT * FROM stage_metric_series`,
	}
	for _, q := range creates {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func nullable(v *float64) any {
	if v == nil {
		return nil
	}
	return *v
}

// copyMetaRows scans src and inserts every row through dstSQL (whose parameter
// count must match the selected columns).
func copyMetaRows(ctx context.Context, tx *sql.Tx, src *sql.DB, dstSQL, srcSQL string) error {
	rows, err := src.QueryContext(ctx, srcSQL)
	if err != nil {
		return err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return err
	}
	holders := make([]string, len(cols))
	for i := range holders {
		holders[i] = "?"
	}
	stmt, err := tx.PrepareContext(ctx, dstSQL)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		if _, err := stmt.ExecContext(ctx, vals...); err != nil {
			return err
		}
	}
	return rows.Err()
}

// TableInfo is one Workbench schema entry.
type TableInfo struct {
	Name     string       `json:"name"`
	Kind     string       `json:"kind"`
	RowCount int64        `json:"rowCount"`
	Columns  []ColumnInfo `json:"columns"`
}

// ColumnInfo is one column type.
type ColumnInfo struct {
	Name string `json:"name"`
	Type string `json:"type"`
}

var workbenchViews = []string{"onehz", "rr", "one_min"}
var workbenchTables = []string{"daily_metrics", "day_results", "sessions", "band_battery", "band_events", "metric_series"}

// Schema returns the Workbench table list plus curated presets.
func (e *Engine) Schema(ctx context.Context) ([]TableInfo, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	var out []TableInfo
	add := func(name, kind string) error {
		var n int64
		if err := e.db.QueryRowContext(ctx, `SELECT count(*) FROM `+name).Scan(&n); err != nil {
			return err
		}
		rows, err := e.db.QueryContext(ctx, `SELECT column_name, data_type FROM information_schema.columns
			WHERE table_schema='main' AND table_name=? ORDER BY ordinal_position`, name)
		if err != nil {
			return err
		}
		defer rows.Close()
		var cols []ColumnInfo
		for rows.Next() {
			var cname, ctype string
			if err := rows.Scan(&cname, &ctype); err != nil {
				return err
			}
			cols = append(cols, ColumnInfo{Name: cname, Type: ctype})
		}
		out = append(out, TableInfo{Name: name, Kind: kind, RowCount: n, Columns: cols})
		return rows.Err()
	}
	for _, v := range workbenchViews {
		if err := add(v, "view"); err != nil {
			return nil, err
		}
	}
	for _, t := range workbenchTables {
		if err := add(t, "table"); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// QueryResult is the /sql/query payload.
type QueryResult struct {
	Columns    []string `json:"columns"`
	Rows       [][]any  `json:"rows"`
	RowCount   int      `json:"rowCount"`
	Truncated  bool     `json:"truncated"`
	DurationMs int64    `json:"durationMs"`
}

// defaultQueryTimeout bounds Workbench queries and exports when the caller
// does not already impose a shorter deadline.
const defaultQueryTimeout = 30 * time.Second

func withDefaultTimeout(ctx context.Context, d time.Duration) (context.Context, context.CancelFunc) {
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= d {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, d)
}

// Query runs a read-only query, capping the returned rows.
func (e *Engine) Query(ctx context.Context, raw string, maxRows int) (*QueryResult, error) {
	clean, err := sqlguard.Clean(raw)
	if err != nil {
		return nil, err
	}
	if maxRows <= 0 {
		maxRows = 5000
	}
	qctx, cancel := withDefaultTimeout(ctx, defaultQueryTimeout)
	defer cancel()
	e.mu.Lock()
	defer e.mu.Unlock()
	start := time.Now()
	rows, err := e.db.QueryContext(qctx, clean)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := [][]any{}
	truncated := false
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		if len(out) >= maxRows {
			truncated = true
			break
		}
		row := make([]any, len(vals))
		for i, v := range vals {
			row[i] = normalizeValue(v)
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return &QueryResult{
		Columns: cols, Rows: out, RowCount: len(out),
		Truncated: truncated, DurationMs: time.Since(start).Milliseconds(),
	}, nil
}

func normalizeValue(v any) any {
	switch x := v.(type) {
	case nil, bool, string, int64, uint64, float64:
		return x
	case int:
		return int64(x)
	case int8:
		return int64(x)
	case int16:
		return int64(x)
	case int32:
		return int64(x)
	case uint8:
		return int64(x)
	case uint16:
		return int64(x)
	case uint32:
		return int64(x)
	case float32:
		return float64(x)
	case time.Time:
		return x.UTC().Format(time.RFC3339Nano)
	case []byte:
		if utf8.Valid(x) {
			return string(x)
		}
		return base64.StdEncoding.EncodeToString(x)
	case driver.Valuer:
		val, err := x.Value()
		if err == nil {
			return normalizeValue(val)
		}
	}
	if s, ok := v.(fmt.Stringer); ok {
		return s.String()
	}
	return fmt.Sprint(v)
}

// ExportCSV streams a validated SELECT as CSV.
func (e *Engine) ExportCSV(ctx context.Context, raw string, w io.Writer) error {
	clean, err := sqlguard.CleanExport(raw)
	if err != nil {
		return err
	}
	qctx, cancel := withDefaultTimeout(ctx, defaultQueryTimeout)
	defer cancel()
	e.mu.Lock()
	defer e.mu.Unlock()
	rows, err := e.db.QueryContext(qctx, clean)
	if err != nil {
		return err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return err
	}
	cw := csv.NewWriter(w)
	if err := cw.Write(cols); err != nil {
		return err
	}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		rec := make([]string, len(vals))
		for i, v := range vals {
			if v == nil {
				rec[i] = ""
				continue
			}
			rec[i] = fmt.Sprint(normalizeValue(v))
		}
		if err := cw.Write(rec); err != nil {
			return err
		}
	}
	cw.Flush()
	return cw.Error()
}

// ExportParquet writes a validated SELECT to a temp Parquet file and returns
// its path. The caller removes it after serving.
func (e *Engine) ExportParquet(ctx context.Context, raw string) (string, error) {
	clean, err := sqlguard.CleanExport(raw)
	if err != nil {
		return "", err
	}
	f, err := os.CreateTemp(filepath.Join(e.dataDir, "tmp"), "export-*.parquet")
	if err != nil {
		return "", err
	}
	path := f.Name()
	f.Close()
	os.Remove(path)
	qctx, cancel := withDefaultTimeout(ctx, defaultQueryTimeout)
	defer cancel()
	e.mu.Lock()
	defer e.mu.Unlock()
	q := fmt.Sprintf(`COPY (%s) TO %s (FORMAT PARQUET, COMPRESSION ZSTD)`, clean, sqlString(path))
	if _, err := e.db.ExecContext(qctx, q); err != nil {
		os.Remove(path)
		return "", err
	}
	return path, nil
}

// Presets is the curated Workbench query set.
type Preset struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	SQL         string `json:"sql"`
}

// Presets returns six ergonomic starter queries.
func Presets() []Preset {
	return []Preset{
		{
			ID: "daily_overview", Title: "Last 30 days",
			Description: "Readiness, HRV, resting HR and strain for the last 30 days.",
			SQL: `SELECT date, readiness, rmssd, rhr, strain, tst_min, efficiency, source
FROM daily_metrics
ORDER BY date DESC
LIMIT 30`,
		},
		{
			ID: "hr_zones", Title: "Hourly heart rate",
			Description: "Hourly min / avg / max heart rate from the raw 1 Hz stream.",
			SQL: `SELECT time_bucket(INTERVAL 1 HOUR, to_timestamp(ts_ms/1000.0)) AS hour,
       min(hr) AS hr_min, round(avg(hr),1) AS hr_avg, max(hr) AS hr_max, count(*) AS n
FROM onehz
GROUP BY 1
ORDER BY 1`,
		},
		{
			ID: "rr_rmssd", Title: "RR intervals & RMSSD",
			Description: "Beat-to-beat RR distribution and 1-minute RMSSD windows.",
			SQL: `WITH d AS (
  SELECT time_bucket(INTERVAL 1 MINUTE, to_timestamp(ts_ms/1000.0)) AS minute,
         rr_ms,
         rr_ms - lag(rr_ms) OVER (ORDER BY ts_ms, beat_index) AS diff
  FROM rr
  WHERE rr_ms BETWEEN 300 AND 2200
)
SELECT minute,
       quantile_cont(rr_ms, 0.5) AS p50_rr,
       sqrt(avg(diff*diff)) AS rmssd_ms,
       count(*) AS beats
FROM d
WHERE diff IS NULL OR abs(diff) < 500
GROUP BY 1
ORDER BY 1
LIMIT 500`,
		},
		{
			ID: "sleep_debt", Title: "Sleep debt",
			Description: "7-day sleep total vs the 28-day personal baseline.",
			SQL: `SELECT date, tst_min,
       round(avg(tst_min) OVER (ORDER BY date ROWS BETWEEN 28 PRECEDING AND 1 PRECEDING),1) AS baseline_28d,
       round(tst_min - avg(tst_min) OVER (ORDER BY date ROWS BETWEEN 28 PRECEDING AND 1 PRECEDING),1) AS delta
FROM daily_metrics
ORDER BY date DESC
LIMIT 30`,
		},
		{
			ID: "workouts", Title: "Workout load by type",
			Description: "Session count, total minutes and average strain by workout type.",
			SQL: `SELECT type, count(*) AS sessions, round(sum(duration_min),0) AS total_min,
       round(avg(strain),1) AS avg_strain, round(avg(max_hr),0) AS avg_max_hr
FROM sessions
GROUP BY 1
ORDER BY sessions DESC`,
		},
		{
			ID: "battery_events", Title: "Band battery & events",
			Description: "Recent battery samples and the most frequent band events.",
			SQL: `SELECT 'battery' AS kind, to_timestamp(ts_ms/1000.0) AS ts,
       cast(battery_pct AS VARCHAR) AS detail
FROM band_battery
WHERE battery_pct IS NOT NULL
UNION ALL
SELECT 'event' AS kind, to_timestamp(ts_ms/1000.0) AS ts,
       name || CASE WHEN COALESCE(payload_json,'') = '' THEN '' ELSE ' ' || payload_json END AS detail
FROM band_events
ORDER BY ts DESC
LIMIT 100`,
		},
	}
}

// JSONSchema is the /sql/schema response.
type JSONSchema struct {
	Tables  []TableInfo `json:"tables"`
	Presets []Preset    `json:"presets"`
}

// SchemaResponse assembles the Workbench schema payload.
func (e *Engine) SchemaResponse(ctx context.Context) (*JSONSchema, error) {
	tables, err := e.Schema(ctx)
	if err != nil {
		return nil, err
	}
	return &JSONSchema{Tables: tables, Presets: Presets()}, nil
}

// DebugJSON is a helper for tests.
func (e *Engine) DebugJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// ParseInt is a tiny helper kept here to avoid importing strconv in callers.
func ParseInt(s string, def int) int {
	if s == "" {
		return def
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return def
	}
	return n
}
