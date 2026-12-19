// Package store owns DATA_DIR/meta.sqlite: local app metadata and the derived
// daily/session/telemetry tables. It never stores raw 1 Hz data (that lives in
// Parquet) and it never coerces a SQL NULL into a zero.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"openstrap-local/internal/model"

	_ "modernc.org/sqlite"
)

// Store is the meta.sqlite handle.
type Store struct {
	db   *sql.DB
	path string
}

// Open opens (and migrates) DATA_DIR/meta.sqlite in WAL mode.
func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	dsn := "file:" + path + "?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(10000)&_pragma=foreign_keys(ON)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	s := &Store{db: db, path: path}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	// The metadata database contains chat settings and biometric summaries;
	// keep it owner-only where the filesystem supports POSIX modes.
	_ = os.Chmod(path, 0o600)
	return s, nil
}

// Close closes the underlying database.
func (s *Store) Close() error { return s.db.Close() }

// DB exposes the handle for read-only helpers.
func (s *Store) DB() *sql.DB { return s.db }

// Path returns the meta.sqlite path.
func (s *Store) Path() string { return s.path }

// metaSchemaVersion is the current schema version recorded in schema_meta.
const metaSchemaVersion = 2

func (s *Store) migrate() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT)`,
		`CREATE TABLE IF NOT EXISTS snapshots (
			id TEXT PRIMARY KEY, filename TEXT NOT NULL, sha256 TEXT NOT NULL UNIQUE,
			bytes INTEGER NOT NULL, schema_version INTEGER NOT NULL, path TEXT NOT NULL,
			created_at TEXT NOT NULL, ingested_at TEXT, stats_json TEXT)`,
		`CREATE TABLE IF NOT EXISTS uploads (
			id TEXT PRIMARY KEY, snapshot_id TEXT, filename TEXT NOT NULL, sha256 TEXT NOT NULL,
			bytes INTEGER NOT NULL, schema_version INTEGER NOT NULL, duplicate INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL, stats_json TEXT, created_at TEXT NOT NULL, error_msg TEXT)`,
		`CREATE TABLE IF NOT EXISTS day_results (
			day_id TEXT NOT NULL, algo_version INTEGER NOT NULL, payload_json TEXT NOT NULL,
			window_json TEXT NOT NULL DEFAULT '{}', computed_at INTEGER NOT NULL DEFAULT 0,
			finalized INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0,
			partial INTEGER NOT NULL DEFAULT 0, imported INTEGER NOT NULL DEFAULT 0,
			rhr REAL, rmssd REAL, readiness REAL, source TEXT, device_family TEXT,
			PRIMARY KEY (day_id, algo_version))`,
		`CREATE TABLE IF NOT EXISTS metric_series (
			date TEXT NOT NULL, key TEXT NOT NULL, value REAL, PRIMARY KEY (date, key))`,
		`CREATE TABLE IF NOT EXISTS metric_versions (
			date TEXT PRIMARY KEY, algo_version INTEGER, source TEXT, device_family TEXT,
			coverage_devices TEXT, priority_hash TEXT)`,
		`CREATE TABLE IF NOT EXISTS sessions (
			id TEXT PRIMARY KEY, start_ts INTEGER NOT NULL, end_ts INTEGER, type TEXT NOT NULL,
			status TEXT NOT NULL, calories REAL, strain REAL, max_hr REAL, duration_min REAL,
			zone_min_json TEXT, steps INTEGER, cadence_spm INTEGER, hrr_bpm REAL, source TEXT NOT NULL DEFAULT 'manual',
			private INTEGER NOT NULL DEFAULT 0, device_family TEXT, trace_json TEXT, trace_samples INTEGER,
			rpe REAL, created_at INTEGER NOT NULL DEFAULT 0, avg_hr REAL, vo2max_estimate REAL,
			end_ts_fabricated INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS baselines (key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS band_battery (
			device_id TEXT NOT NULL, ts INTEGER NOT NULL, battery_pct REAL, charging INTEGER, wrist_on INTEGER,
			millivolts INTEGER, charge_units INTEGER, source TEXT NOT NULL, PRIMARY KEY (device_id, ts, source))`,
		`CREATE TABLE IF NOT EXISTS band_events (
			device_id TEXT NOT NULL, hex TEXT NOT NULL, event_id INTEGER NOT NULL, name TEXT NOT NULL,
			ts INTEGER NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}', captured_at INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (device_id, hex, event_id))`,
		`CREATE TABLE IF NOT EXISTS raw_archive_frames (
			device_id TEXT NOT NULL, hash BLOB NOT NULL, counter INTEGER, packet_type INTEGER NOT NULL,
			rec_ts INTEGER, captured_at INTEGER NOT NULL, reason TEXT NOT NULL, hex TEXT, frame BLOB,
			PRIMARY KEY (device_id, hash, captured_at))`,
		`CREATE TABLE IF NOT EXISTS devices (
			id TEXT PRIMARY KEY, adapter_id TEXT, remote_id TEXT, label TEXT, tier TEXT,
			first_seen INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0,
			role TEXT NOT NULL DEFAULT 'paired', wearing INTEGER NOT NULL DEFAULT 1,
			wearing_set_ts INTEGER, battery_pct INTEGER, battery_ts INTEGER)`,
		`CREATE TABLE IF NOT EXISTS decode_quarantine (
			id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_id TEXT, device_id TEXT, utc_day INTEGER,
			fingerprint INTEGER, rows INTEGER, error TEXT, created_at TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS raw_days (
			utc_day INTEGER PRIMARY KEY, onehz_rows INTEGER NOT NULL DEFAULT 0,
			rr_rows INTEGER NOT NULL DEFAULT 0, from_archive INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS archive_buckets (
			device_id TEXT NOT NULL, utc_day INTEGER NOT NULL, snapshot_id TEXT,
			fingerprint INTEGER NOT NULL, codec INTEGER NOT NULL, onehz_rows INTEGER NOT NULL,
			rr_rows INTEGER NOT NULL, from_ts INTEGER, to_ts INTEGER, created_at TEXT NOT NULL,
			PRIMARY KEY (device_id, utc_day))`,
		`CREATE TABLE IF NOT EXISTS domain_rows (
			table_name TEXT NOT NULL, row_key TEXT NOT NULL, snapshot_id TEXT, payload_json TEXT NOT NULL,
			PRIMARY KEY (table_name, row_key))`,
		`CREATE TABLE IF NOT EXISTS ai_config (
			id INTEGER PRIMARY KEY CHECK (id = 1), provider TEXT NOT NULL, base_url TEXT,
			model TEXT NOT NULL, api_key TEXT, updated_at TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS ai_reports (
			id TEXT PRIMARY KEY, preset TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
			window_days INTEGER NOT NULL, generated_at TEXT NOT NULL, title TEXT NOT NULL,
			summary TEXT NOT NULL, markdown TEXT NOT NULL, tokens INTEGER NOT NULL DEFAULT 0,
			latency_ms INTEGER NOT NULL DEFAULT 0, error TEXT)`,
		`CREATE TABLE IF NOT EXISTS ingest_state (
			snapshot_id TEXT PRIMARY KEY, completed_at TEXT NOT NULL, stats_json TEXT)`,
		`CREATE INDEX IF NOT EXISTS idx_day_results_day ON day_results (day_id)`,
		`CREATE INDEX IF NOT EXISTS idx_metric_series_date ON metric_series (date)`,
		`CREATE INDEX IF NOT EXISTS idx_sessions_start ON sessions (start_ts)`,
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range stmts {
		if _, err := tx.Exec(q); err != nil {
			return fmt.Errorf("migrate: %w", err)
		}
	}
	// Idempotent column migrations for databases created by older builds.
	if err := ensureColumn(tx, "uploads", "error_msg", `ALTER TABLE uploads ADD COLUMN error_msg TEXT`); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	if _, err := tx.Exec(`INSERT INTO schema_meta (key,value) VALUES ('schema_version', ?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value`, fmt.Sprint(metaSchemaVersion)); err != nil {
		return fmt.Errorf("migrate schema version: %w", err)
	}
	return tx.Commit()
}

// ensureColumn adds column via ddl when it is missing from table. It relies on
// PRAGMA table_info and is safe to run on every startup.
func ensureColumn(tx *sql.Tx, table, column, ddl string) error {
	rows, err := tx.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		return err
	}
	cols, err := rows.Columns()
	if err != nil {
		return err
	}
	found := false
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		if len(vals) >= 2 {
			if name, ok := vals[1].(string); ok && name == column {
				found = true
			}
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if found {
		return nil
	}
	_, err = tx.Exec(ddl)
	return err
}

// --- snapshots & uploads ---

// SnapshotBySHA returns a snapshot by content hash, or nil.
func (s *Store) SnapshotBySHA(ctx context.Context, sha string) (*model.Snapshot, error) {
	row := s.db.QueryRowContext(ctx, `SELECT id,filename,sha256,bytes,schema_version,path,created_at,COALESCE(ingested_at,''),COALESCE(stats_json,'') FROM snapshots WHERE sha256=?`, sha)
	var sn model.Snapshot
	if err := row.Scan(&sn.ID, &sn.Filename, &sn.SHA256, &sn.Bytes, &sn.SchemaVersion, &sn.Path, &sn.CreatedAt, &sn.IngestedAt, &sn.StatsJSON); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	return &sn, nil
}

// SaveSnapshot inserts a snapshot row. It returns the existing row when the
// content hash is already known.
func (s *Store) SaveSnapshot(ctx context.Context, sn model.Snapshot) (*model.Snapshot, bool, error) {
	existing, err := s.SnapshotBySHA(ctx, sn.SHA256)
	if err != nil {
		return nil, false, err
	}
	if existing != nil {
		return existing, true, nil
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO snapshots (id,filename,sha256,bytes,schema_version,path,created_at) VALUES (?,?,?,?,?,?,?)`,
		sn.ID, sn.Filename, sn.SHA256, sn.Bytes, sn.SchemaVersion, sn.Path, sn.CreatedAt)
	if err != nil {
		// A racing upload may have inserted it; re-read.
		if again, e := s.SnapshotBySHA(ctx, sn.SHA256); e == nil && again != nil {
			return again, true, nil
		}
		return nil, false, err
	}
	return &sn, false, nil
}

// MarkSnapshotIngested records completion and stats.
func (s *Store) MarkSnapshotIngested(ctx context.Context, id, statsJSON string) error {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	_, err := s.db.ExecContext(ctx, `UPDATE snapshots SET ingested_at=?, stats_json=? WHERE id=?`, now, statsJSON, id)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO ingest_state (snapshot_id, completed_at, stats_json) VALUES (?,?,?)
		ON CONFLICT(snapshot_id) DO UPDATE SET completed_at=excluded.completed_at, stats_json=excluded.stats_json`, id, now, statsJSON)
	return err
}

// SnapshotIngested reports whether a snapshot has completed ingestion.
func (s *Store) SnapshotIngested(ctx context.Context, id string) bool {
	var n int
	_ = s.db.QueryRowContext(ctx, `SELECT count(*) FROM ingest_state WHERE snapshot_id=?`, id).Scan(&n)
	return n > 0
}

// LatestSnapshot returns the newest snapshot, or nil.
func (s *Store) LatestSnapshot(ctx context.Context) (*model.Snapshot, error) {
	row := s.db.QueryRowContext(ctx, `SELECT id,filename,sha256,bytes,schema_version,path,created_at,COALESCE(ingested_at,''),COALESCE(stats_json,'')
		FROM snapshots ORDER BY created_at DESC LIMIT 1`)
	var sn model.Snapshot
	if err := row.Scan(&sn.ID, &sn.Filename, &sn.SHA256, &sn.Bytes, &sn.SchemaVersion, &sn.Path, &sn.CreatedAt, &sn.IngestedAt, &sn.StatsJSON); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	return &sn, nil
}

// RecordUpload persists an upload run.
func (s *Store) RecordUpload(ctx context.Context, run model.UploadRun) error {
	stats, _ := json.Marshal(run.Stats)
	dup := 0
	if run.Duplicate {
		dup = 1
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO uploads (id,snapshot_id,filename,sha256,bytes,schema_version,duplicate,status,stats_json,created_at,error_msg)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)`, run.UploadID, nullStr(run.SnapshotID), run.Filename, run.SHA256, run.Bytes, run.SchemaVersion, dup, run.Status, string(stats), run.CreatedAt, nullStr(run.Error))
	return err
}

// RecordUploadError marks an upload run as failed and records its error text.
func (s *Store) RecordUploadError(ctx context.Context, id, msg string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE uploads SET status='error', error_msg=? WHERE id=?`, msg, id)
	return err
}

// UpdateUploadStats rewrites an upload's status/stats after ingestion.
func (s *Store) UpdateUploadStats(ctx context.Context, id, status string, stats model.UploadStats, duplicate bool) error {
	b, _ := json.Marshal(stats)
	dup := 0
	if duplicate {
		dup = 1
	}
	_, err := s.db.ExecContext(ctx, `UPDATE uploads SET status=?, stats_json=?, duplicate=? WHERE id=?`, status, string(b), dup, id)
	return err
}

// ListUploads returns uploads newest first.
func (s *Store) ListUploads(ctx context.Context, limit int) ([]model.UploadRun, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id,status,filename,sha256,bytes,schema_version,duplicate,COALESCE(stats_json,'{}'),created_at,COALESCE(error_msg,'')
		FROM uploads ORDER BY created_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.UploadRun
	for rows.Next() {
		var u model.UploadRun
		var dup int
		var statsJSON string
		if err := rows.Scan(&u.UploadID, &u.Status, &u.Filename, &u.SHA256, &u.Bytes, &u.SchemaVersion, &dup, &statsJSON, &u.CreatedAt, &u.Error); err != nil {
			return nil, err
		}
		u.Duplicate = dup != 0
		_ = json.Unmarshal([]byte(statsJSON), &u.Stats)
		out = append(out, u)
	}
	return out, rows.Err()
}

// --- daily ---

// UpsertDayResult inserts a day result, or updates it only while the stored row
// is unfinalized.
func (s *Store) UpsertDayResult(ctx context.Context, dayID string, algoVersion int64, payloadJSON, windowJSON string, computedAt int64, finalized, skipped, partial, imported bool, rhr, rmssd, readiness *float64, source, deviceFamily string) error {
	b2i := func(b bool) int {
		if b {
			return 1
		}
		return 0
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO day_results
		(day_id,algo_version,payload_json,window_json,computed_at,finalized,skipped,partial,imported,rhr,rmssd,readiness,source,device_family)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(day_id,algo_version) DO UPDATE SET
			payload_json=excluded.payload_json, window_json=excluded.window_json, computed_at=excluded.computed_at,
			finalized=excluded.finalized, skipped=excluded.skipped, partial=excluded.partial, imported=excluded.imported,
			rhr=excluded.rhr, rmssd=excluded.rmssd, readiness=excluded.readiness,
			source=excluded.source, device_family=excluded.device_family
		WHERE day_results.finalized=0`,
		dayID, algoVersion, payloadJSON, windowJSON, computedAt, b2i(finalized), b2i(skipped), b2i(partial), b2i(imported),
		rhr, rmssd, readiness, source, deviceFamily)
	return err
}

// UpsertMetric stores one metric value, preserving NULL.
func (s *Store) UpsertMetric(ctx context.Context, date, key string, value *float64) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO metric_series (date,key,value) VALUES (?,?,?)
		ON CONFLICT(date,key) DO UPDATE SET value=excluded.value`, date, key, value)
	return err
}

// UpsertMetricVersion stores provenance for a day.
func (s *Store) UpsertMetricVersion(ctx context.Context, date string, algoVersion *int64, source, deviceFamily, coverage, priorityHash string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO metric_versions (date,algo_version,source,device_family,coverage_devices,priority_hash)
		VALUES (?,?,?,?,?,?)
		ON CONFLICT(date) DO UPDATE SET algo_version=excluded.algo_version, source=excluded.source,
			device_family=excluded.device_family, coverage_devices=excluded.coverage_devices, priority_hash=excluded.priority_hash`,
		date, algoVersion, nullStr(source), nullStr(deviceFamily), nullStr(coverage), nullStr(priorityHash))
	return err
}

// UpsertSession stores a workout row (latest wins).
func (s *Store) UpsertSession(ctx context.Context, x model.Session) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO sessions
		(id,start_ts,end_ts,type,status,calories,strain,max_hr,duration_min,zone_min_json,steps,cadence_spm,hrr_bpm,
		 source,private,device_family,trace_json,trace_samples,rpe,created_at,avg_hr,vo2max_estimate,end_ts_fabricated)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			start_ts=excluded.start_ts,end_ts=excluded.end_ts,type=excluded.type,status=excluded.status,
			calories=excluded.calories,strain=excluded.strain,max_hr=excluded.max_hr,duration_min=excluded.duration_min,
			zone_min_json=excluded.zone_min_json,steps=excluded.steps,cadence_spm=excluded.cadence_spm,hrr_bpm=excluded.hrr_bpm,
			source=excluded.source,private=excluded.private,device_family=excluded.device_family,trace_json=excluded.trace_json,
			trace_samples=excluded.trace_samples,rpe=excluded.rpe,created_at=excluded.created_at,avg_hr=excluded.avg_hr,
			vo2max_estimate=excluded.vo2max_estimate,end_ts_fabricated=excluded.end_ts_fabricated`,
		x.ID, x.StartTs, x.EndTs, x.Type, x.Status, x.Calories, x.Strain, x.MaxHr, x.DurationMin, x.ZoneMinJSON,
		x.Steps, nil, x.HRR, x.Source, b2i(x.Private), nullStr(x.DeviceFamily), nil, nil, x.RPE, x.CreatedAt,
		x.AvgHr, x.VO2MaxEstimate, b2i(x.EndFabricated))
	return err
}

// UpsertBaseline stores a baseline blob.
func (s *Store) UpsertBaseline(ctx context.Context, key, payloadJSON string, updatedAt int64) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO baselines (key,payload_json,updated_at) VALUES (?,?,?)
		ON CONFLICT(key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at`, key, payloadJSON, updatedAt)
	return err
}

// UpsertBattery inserts/replaces a battery sample.
func (s *Store) UpsertBattery(ctx context.Context, deviceID string, ts int64, pct *float64, charging, wristOn *int64, millivolts *int64, chargeUnits *int64, source string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO band_battery (device_id,ts,battery_pct,charging,wrist_on,millivolts,charge_units,source)
		VALUES (?,?,?,?,?,?,?,?)
		ON CONFLICT(device_id,ts,source) DO UPDATE SET battery_pct=excluded.battery_pct, charging=excluded.charging,
			wrist_on=excluded.wrist_on, millivolts=excluded.millivolts, charge_units=excluded.charge_units`,
		deviceID, ts, pct, charging, wristOn, millivolts, chargeUnits, source)
	return err
}

// UpsertBandEvent inserts/replaces a band event.
func (s *Store) UpsertBandEvent(ctx context.Context, deviceID, hex string, eventID int64, name string, ts int64, payloadJSON string, capturedAt int64) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO band_events (device_id,hex,event_id,name,ts,payload_json,captured_at)
		VALUES (?,?,?,?,?,?,?)
		ON CONFLICT(device_id,hex,event_id) DO UPDATE SET name=excluded.name, ts=excluded.ts,
			payload_json=excluded.payload_json, captured_at=excluded.captured_at`,
		deviceID, hex, eventID, name, ts, payloadJSON, capturedAt)
	return err
}

// UpsertRawFrame inserts/replaces a raw archive frame.
func (s *Store) UpsertRawFrame(ctx context.Context, deviceID string, hash []byte, counter, packetType *int64, recTs *int64, capturedAt int64, reason, hex string, frame []byte) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO raw_archive_frames (device_id,hash,counter,packet_type,rec_ts,captured_at,reason,hex,frame)
		VALUES (?,?,?,?,?,?,?,?,?)
		ON CONFLICT(device_id,hash,captured_at) DO UPDATE SET counter=excluded.counter, packet_type=excluded.packet_type,
			rec_ts=excluded.rec_ts, reason=excluded.reason, hex=excluded.hex, frame=excluded.frame`,
		deviceID, hash, counter, packetType, recTs, capturedAt, reason, hex, frame)
	return err
}

// UpsertDevice stores a paired device.
func (s *Store) UpsertDevice(ctx context.Context, id, adapterID, remoteID, label, tier string, firstSeen, lastSeen int64, role string, wearing int64, wearingSetTs *int64, batteryPct *int64, batteryTs *int64) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO devices (id,adapter_id,remote_id,label,tier,first_seen,last_seen,role,wearing,wearing_set_ts,battery_pct,battery_ts)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET adapter_id=excluded.adapter_id, remote_id=excluded.remote_id, label=excluded.label,
			tier=excluded.tier, first_seen=excluded.first_seen, last_seen=excluded.last_seen, role=excluded.role,
			wearing=excluded.wearing, wearing_set_ts=excluded.wearing_set_ts, battery_pct=excluded.battery_pct, battery_ts=excluded.battery_ts`,
		id, nullStr(adapterID), nullStr(remoteID), nullStr(label), nullStr(tier), firstSeen, lastSeen, role, wearing, wearingSetTs, batteryPct, batteryTs)
	return err
}

// AddQuarantine records a bucket that failed OSA1 decoding. Re-ingesting the
// same snapshot does not inflate the quarantine count.
func (s *Store) AddQuarantine(ctx context.Context, snapshotID, deviceID string, utcDay int64, fingerprint uint64, rows int, errMsg string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO decode_quarantine (snapshot_id,device_id,utc_day,fingerprint,rows,error,created_at)
		SELECT ?,?,?,?,?,?,?
		WHERE NOT EXISTS (
			SELECT 1 FROM decode_quarantine WHERE snapshot_id=? AND device_id=? AND utc_day=?
		)`,
		snapshotID, deviceID, utcDay, int64(fingerprint), rows, errMsg, time.Now().UTC().Format(time.RFC3339Nano),
		snapshotID, deviceID, utcDay)
	return err
}

// UpsertRawDay records the per-day raw row counts and whether archive rows
// contributed.
func (s *Store) UpsertRawDay(ctx context.Context, utcDay, onehzRows, rrRows int64, fromArchive bool) error {
	fa := 0
	if fromArchive {
		fa = 1
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO raw_days (utc_day,onehz_rows,rr_rows,from_archive) VALUES (?,?,?,?)
		ON CONFLICT(utc_day) DO UPDATE SET onehz_rows=excluded.onehz_rows, rr_rows=excluded.rr_rows,
			from_archive=MAX(raw_days.from_archive, excluded.from_archive)`, utcDay, onehzRows, rrRows, fa)
	return err
}

// ArchiveBucketFingerprint returns the last decoded fingerprint for a bucket.
func (s *Store) ArchiveBucketFingerprint(ctx context.Context, deviceID string, utcDay int64) (uint64, bool) {
	var fp int64
	if err := s.db.QueryRowContext(ctx, `SELECT fingerprint FROM archive_buckets WHERE device_id=? AND utc_day=?`, deviceID, utcDay).Scan(&fp); err != nil {
		return 0, false
	}
	return uint64(fp), true
}

// SaveArchiveBucket records a decoded archive bucket.
func (s *Store) SaveArchiveBucket(ctx context.Context, snapshotID, deviceID string, utcDay int64, fingerprint uint64, codecID, onehzRows, rrRows int, fromTs, toTs *int64) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO archive_buckets
		(device_id,utc_day,snapshot_id,fingerprint,codec,onehz_rows,rr_rows,from_ts,to_ts,created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(device_id,utc_day) DO UPDATE SET snapshot_id=excluded.snapshot_id, fingerprint=excluded.fingerprint,
			codec=excluded.codec, onehz_rows=excluded.onehz_rows, rr_rows=excluded.rr_rows,
			from_ts=excluded.from_ts, to_ts=excluded.to_ts, created_at=excluded.created_at`,
		deviceID, utcDay, snapshotID, int64(fingerprint), codecID, onehzRows, rrRows, fromTs, toTs, time.Now().UTC().Format(time.RFC3339Nano))
	return err
}

// UpsertDomainRow stores an optional domain-table row as JSON.
func (s *Store) UpsertDomainRow(ctx context.Context, table, rowKey, snapshotID, payloadJSON string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO domain_rows (table_name,row_key,snapshot_id,payload_json) VALUES (?,?,?,?)
		ON CONFLICT(table_name,row_key) DO UPDATE SET snapshot_id=excluded.snapshot_id, payload_json=excluded.payload_json`,
		table, rowKey, snapshotID, payloadJSON)
	return err
}

// --- reads ---

// LoadDayPoints loads every day_result with its metric series and provenance,
// sorted ascending by date.
func (s *Store) LoadDayPoints(ctx context.Context) ([]model.DayPoint, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT d.day_id, d.algo_version, d.imported, d.finalized, d.partial, d.skipped,
		       COALESCE(NULLIF(v.source,''), NULLIF(d.source,''), ''),
		       COALESCE(NULLIF(v.device_family,''), NULLIF(d.device_family,''), '')
		FROM day_results d
		LEFT JOIN metric_versions v ON v.date = d.day_id
		WHERE d.algo_version = (SELECT MAX(d2.algo_version) FROM day_results d2 WHERE d2.day_id = d.day_id)
		ORDER BY d.day_id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	byDate := map[string]*model.DayPoint{}
	var order []string
	for rows.Next() {
		var d model.DayPoint
		var imp, fin, part, skip int
		if err := rows.Scan(&d.Date, &d.AlgoVersion, &imp, &fin, &part, &skip, &d.Source, &d.DeviceFamily); err != nil {
			return nil, err
		}
		d.Imported, d.Finalized, d.Partial, d.Skipped = imp != 0, fin != 0, part != 0, skip != 0
		d.Metrics = map[string]*float64{}
		cp := d
		byDate[d.Date] = &cp
		order = append(order, d.Date)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	mrows, err := s.db.QueryContext(ctx, `SELECT date,key,value FROM metric_series`)
	if err != nil {
		return nil, err
	}
	defer mrows.Close()
	for mrows.Next() {
		var date, key string
		var val sql.NullFloat64
		if err := mrows.Scan(&date, &key, &val); err != nil {
			return nil, err
		}
		if p, ok := byDate[date]; ok {
			if val.Valid {
				v := val.Float64
				p.Metrics[key] = &v
			} else {
				p.Metrics[key] = nil
			}
		}
	}
	if err := mrows.Err(); err != nil {
		return nil, err
	}
	out := make([]model.DayPoint, 0, len(order))
	for _, date := range order {
		out = append(out, *byDate[date])
	}
	return out, nil
}

// DayResult returns the selected day's stored payload.
func (s *Store) DayResult(ctx context.Context, date string) (algoVersion int64, payloadJSON, windowJSON, source, deviceFamily string, finalized, partial, imported, skipped bool, found bool, err error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT d.algo_version, d.payload_json, d.window_json, COALESCE(d.source,''), COALESCE(d.device_family,''),
		       d.finalized, d.partial, d.imported, d.skipped
		FROM day_results d WHERE d.day_id=?
		ORDER BY d.algo_version DESC LIMIT 1`, date)
	var fin, part, imp, skip int
	err = row.Scan(&algoVersion, &payloadJSON, &windowJSON, &source, &deviceFamily, &fin, &part, &imp, &skip)
	if err == sql.ErrNoRows {
		return 0, "", "", "", "", false, false, false, false, false, nil
	}
	if err != nil {
		return 0, "", "", "", "", false, false, false, false, false, err
	}
	return algoVersion, payloadJSON, windowJSON, source, deviceFamily, fin != 0, part != 0, imp != 0, skip != 0, true, nil
}

// Sessions loads sessions, optionally filtered by local date range and type.
// offsetMin is applied to start_ts to derive the local date.
func (s *Store) Sessions(ctx context.Context, from, to, typ string, offsetMin int) ([]model.Session, []string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,start_ts,end_ts,type,status,duration_min,strain,calories,max_hr,avg_hr,source,COALESCE(device_family,''),COALESCE(zone_min_json,'')
		FROM sessions ORDER BY start_ts ASC`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var out []model.Session
	dates := map[string]bool{}
	for rows.Next() {
		var x model.Session
		var end sql.NullInt64
		var dur, maxHR, avgHR, strain, cal sql.NullFloat64
		if err := rows.Scan(&x.ID, &x.StartTs, &end, &x.Type, &x.Status, &dur, &strain, &cal, &maxHR, &avgHR, &x.Source, &x.DeviceFamily, &x.ZoneMinJSON); err != nil {
			return nil, nil, err
		}
		if end.Valid {
			v := end.Int64
			x.EndTs = &v
		}
		if dur.Valid {
			v := dur.Float64
			x.DurationMin = &v
		}
		if strain.Valid {
			v := strain.Float64
			x.Strain = &v
		}
		if cal.Valid {
			v := cal.Float64
			x.Calories = &v
		}
		if maxHR.Valid {
			v := maxHR.Float64
			x.MaxHr = &v
		}
		if avgHR.Valid {
			v := avgHR.Float64
			x.AvgHr = &v
		}
		day := time.Unix(x.StartTs+int64(offsetMin)*60, 0).UTC().Format("2006-01-02")
		if from != "" && day < from {
			continue
		}
		if to != "" && day > to {
			continue
		}
		if typ != "" && !strings.EqualFold(x.Type, typ) {
			continue
		}
		dates[day] = true
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	ds := make([]string, 0, len(dates))
	for d := range dates {
		ds = append(ds, d)
	}
	return out, ds, nil
}

// SessionByID returns one session in API shape, or nil when absent.
func (s *Store) SessionByID(ctx context.Context, id string) (*model.SessionRow, error) {
	row := s.db.QueryRowContext(ctx, `SELECT id,start_ts,end_ts,type,status,duration_min,strain,calories,max_hr,avg_hr,source
		FROM sessions WHERE id=?`, id)
	var sid, typ, status, source string
	var start int64
	var end sql.NullInt64
	var dur, strain, cal, maxHR, avgHR sql.NullFloat64
	if err := row.Scan(&sid, &start, &end, &typ, &status, &dur, &strain, &cal, &maxHR, &avgHR, &source); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	offset := s.TZOffsetMinutes(ctx)
	out := &model.SessionRow{
		ID:        sid,
		Date:      time.Unix(start+int64(offset)*60, 0).UTC().Format("2006-01-02"),
		StartTsMs: start * 1000, Type: typ, Status: status, Source: source,
	}
	if end.Valid {
		v := end.Int64 * 1000
		out.EndTsMs = &v
	}
	if dur.Valid {
		v := dur.Float64
		out.DurationMin = &v
	}
	if strain.Valid {
		v := strain.Float64
		out.Strain = &v
	}
	if cal.Valid {
		v := cal.Float64
		out.Calories = &v
	}
	if maxHR.Valid {
		v := maxHR.Float64
		out.MaxHr = &v
	}
	if avgHR.Valid {
		v := avgHR.Float64
		out.AvgHr = &v
	}
	return out, nil
}

// AllSessions returns every session (used by insights).
func (s *Store) AllSessions(ctx context.Context) ([]model.Session, error) {
	out, _, err := s.Sessions(ctx, "", "", "", s.TZOffsetMinutes(ctx))
	return out, err
}

// TZOffsetMinutes reads the travel guard baseline, defaulting to 0.
func (s *Store) TZOffsetMinutes(ctx context.Context) int {
	var payload string
	if err := s.db.QueryRowContext(ctx, `SELECT payload_json FROM baselines WHERE key='tz_travel_guard'`).Scan(&payload); err != nil {
		return 0
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(payload), &m); err != nil {
		return 0
	}
	if v, ok := m["offset_min"].(float64); ok {
		return int(v)
	}
	return 0
}

// Counts returns the status counts. Raw row counts are supplied by the Parquet
// layer because they are not stored in meta.sqlite.
func (s *Store) Counts(ctx context.Context) (model.Counts, error) {
	var c model.Counts
	q := func(dst *int, query string, args ...any) error {
		var n sql.NullInt64
		if err := s.db.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
			return err
		}
		if n.Valid {
			*dst = int(n.Int64)
		}
		return nil
	}
	if err := q(&c.Days, `SELECT COUNT(DISTINCT day_id) FROM day_results`); err != nil {
		return c, err
	}
	if err := q(&c.ImportedDays, `SELECT COUNT(*) FROM day_results d
		WHERE d.imported=1 AND d.algo_version=(SELECT MAX(d2.algo_version) FROM day_results d2 WHERE d2.day_id=d.day_id)`); err != nil {
		return c, err
	}
	if err := q(&c.NativeDays, `SELECT COUNT(*) FROM day_results d
		WHERE d.imported=0 AND d.algo_version=(SELECT MAX(d2.algo_version) FROM day_results d2 WHERE d2.day_id=d.day_id)`); err != nil {
		return c, err
	}
	if err := q(&c.Sessions, `SELECT COUNT(*) FROM sessions`); err != nil {
		return c, err
	}
	if err := q(&c.ArchiveBuckets, `SELECT COUNT(*) FROM archive_buckets`); err != nil {
		return c, err
	}
	if err := q(&c.BatteryRows, `SELECT COUNT(*) FROM band_battery`); err != nil {
		return c, err
	}
	if err := q(&c.BandEvents, `SELECT COUNT(*) FROM band_events`); err != nil {
		return c, err
	}
	if err := q(&c.RawFrames, `SELECT COUNT(*) FROM raw_archive_frames`); err != nil {
		return c, err
	}
	if err := q(&c.QuarantinedBuckets, `SELECT COUNT(*) FROM decode_quarantine`); err != nil {
		return c, err
	}
	return c, nil
}

// AlgoVersions returns the distinct day_result algo versions ascending.
func (s *Store) AlgoVersions(ctx context.Context) ([]int64, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT algo_version FROM day_results ORDER BY algo_version ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []int64{}
	for rows.Next() {
		var v int64
		if err := rows.Scan(&v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// DailyDateRange returns the min/max date in day_results.
func (s *Store) DailyDateRange(ctx context.Context) (string, string, error) {
	var mn, mx sql.NullString
	if err := s.db.QueryRowContext(ctx, `SELECT MIN(day_id), MAX(day_id) FROM day_results`).Scan(&mn, &mx); err != nil {
		return "", "", err
	}
	return mn.String, mx.String, nil
}

// BandTsRange returns the min/max timestamp in milliseconds across band
// battery, events and raw archive frames, or 0, 0 when no rows exist.
func (s *Store) BandTsRange(ctx context.Context) (int64, int64, error) {
	var mn, mx sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT MIN(t), MAX(t) FROM (
		SELECT ts*1000 AS t FROM band_battery
		UNION ALL
		SELECT ts*1000 AS t FROM band_events
		UNION ALL
		SELECT CASE WHEN rec_ts IS NOT NULL THEN rec_ts*1000
		            WHEN captured_at < 100000000000 THEN captured_at*1000
		            ELSE captured_at END AS t
		FROM raw_archive_frames
	)`).Scan(&mn, &mx)
	if err != nil {
		return 0, 0, err
	}
	if !mn.Valid || !mx.Valid {
		return 0, 0, nil
	}
	return mn.Int64, mx.Int64, nil
}

// SessionTsRange returns min/max start_ts in seconds.
func (s *Store) SessionTsRange(ctx context.Context) (int64, int64, bool, error) {
	var mn, mx sql.NullInt64
	if err := s.db.QueryRowContext(ctx, `SELECT MIN(start_ts), MAX(start_ts) FROM sessions`).Scan(&mn, &mx); err != nil {
		return 0, 0, false, err
	}
	return mn.Int64, mx.Int64, mn.Valid && mx.Valid, nil
}

// BatteryRow is a battery sample in API shape.
type BatteryRow struct {
	TsMs int64   `json:"tsMs"`
	Pct  float64 `json:"pct"`
}

// EventRow is a band event in API shape.
type EventRow struct {
	TsMs    int64  `json:"tsMs"`
	Name    string `json:"name"`
	Payload string `json:"payload"`
}

// BandData returns battery and events in a time range, plus event counts and
// the raw archive summary.
func (s *Store) BandData(ctx context.Context, fromMs, toMs int64) ([]BatteryRow, []EventRow, map[string]int, int, map[string]int, error) {
	brows, err := s.db.QueryContext(ctx, `SELECT ts,battery_pct FROM band_battery WHERE battery_pct IS NOT NULL AND ts*1000 BETWEEN ? AND ? ORDER BY ts ASC`, fromMs, toMs)
	if err != nil {
		return nil, nil, nil, 0, nil, err
	}
	var battery []BatteryRow
	for brows.Next() {
		var ts int64
		var pct sql.NullFloat64
		if err := brows.Scan(&ts, &pct); err != nil {
			brows.Close()
			return nil, nil, nil, 0, nil, err
		}
		if pct.Valid {
			battery = append(battery, BatteryRow{TsMs: ts * 1000, Pct: pct.Float64})
		}
	}
	brows.Close()

	erows, err := s.db.QueryContext(ctx, `SELECT ts,name,payload_json FROM band_events WHERE ts*1000 BETWEEN ? AND ? ORDER BY ts ASC`, fromMs, toMs)
	if err != nil {
		return nil, nil, nil, 0, nil, err
	}
	var events []EventRow
	eventCounts := map[string]int{}
	for erows.Next() {
		var ts int64
		var name, payload string
		if err := erows.Scan(&ts, &name, &payload); err != nil {
			erows.Close()
			return nil, nil, nil, 0, nil, err
		}
		events = append(events, EventRow{TsMs: ts * 1000, Name: name, Payload: payload})
		eventCounts[name]++
	}
	erows.Close()

	var total int
	var reasons map[string]int = map[string]int{}
	rrows, err := s.db.QueryContext(ctx, `SELECT reason,COUNT(*) FROM raw_archive_frames
		WHERE COALESCE(rec_ts*1000, CASE WHEN captured_at < 100000000000 THEN captured_at*1000 ELSE captured_at END) BETWEEN ? AND ?
		GROUP BY reason`, fromMs, toMs)
	if err != nil {
		return battery, events, eventCounts, 0, reasons, err
	}
	defer rrows.Close()
	for rrows.Next() {
		var reason string
		var n int
		if err := rrows.Scan(&reason, &n); err != nil {
			return battery, events, eventCounts, 0, reasons, err
		}
		reasons[reason] = n
		total += n
	}
	return battery, events, eventCounts, total, reasons, nil
}

// LatestBattery returns the newest non-null battery percentage.
func (s *Store) LatestBattery(ctx context.Context) (*float64, int64) {
	var pct sql.NullFloat64
	var ts sql.NullInt64
	_ = s.db.QueryRowContext(ctx, `SELECT battery_pct,ts FROM band_battery WHERE battery_pct IS NOT NULL ORDER BY ts DESC LIMIT 1`).Scan(&pct, &ts)
	if !pct.Valid {
		return nil, 0
	}
	v := pct.Float64
	return &v, ts.Int64 * 1000
}

// CountBandEvents returns the total number of stored band events.
func (s *Store) CountBandEvents(ctx context.Context) int64 {
	var n int64
	_ = s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM band_events`).Scan(&n)
	return n
}

// DomainCounts returns the row count per optional domain table.
func (s *Store) DomainCounts(ctx context.Context) (map[string]int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT table_name,COUNT(*) FROM domain_rows GROUP BY table_name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var name string
		var n int
		if err := rows.Scan(&name, &n); err != nil {
			return nil, err
		}
		out[name] = n
	}
	return out, rows.Err()
}

// RawDays returns the per-day raw summary recorded at ingest.
func (s *Store) RawDays(ctx context.Context) (map[int64]struct {
	OneHz, RR   int64
	FromArchive bool
}, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT utc_day,onehz_rows,rr_rows,from_archive FROM raw_days`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]struct {
		OneHz, RR   int64
		FromArchive bool
	}{}
	for rows.Next() {
		var day, o, r int64
		var fa int
		if err := rows.Scan(&day, &o, &r, &fa); err != nil {
			return nil, err
		}
		out[day] = struct {
			OneHz, RR   int64
			FromArchive bool
		}{o, r, fa != 0}
	}
	return out, rows.Err()
}

// --- AI config & reports ---

// AIConfigRecord is the stored AI configuration (including the secret).
type AIConfigRecord struct {
	Provider    string
	BaseURL     string
	Model       string
	APIKey      string
	ClearAPIKey bool
}

// LoadAIConfig reads the stored config, or nil when none exists.
func (s *Store) LoadAIConfig(ctx context.Context) (*AIConfigRecord, error) {
	row := s.db.QueryRowContext(ctx, `SELECT provider,COALESCE(base_url,''),model,COALESCE(api_key,'') FROM ai_config WHERE id=1`)
	var c AIConfigRecord
	if err := row.Scan(&c.Provider, &c.BaseURL, &c.Model, &c.APIKey); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	return &c, nil
}

// SaveAIConfig stores the AI configuration. An empty apiKey keeps the existing
// key when one is already stored; ClearAPIKey removes any stored key.
func (s *Store) SaveAIConfig(ctx context.Context, c AIConfigRecord) error {
	key := c.APIKey
	if c.ClearAPIKey {
		key = ""
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO ai_config (id,provider,base_url,model,api_key,updated_at) VALUES (1,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET provider=excluded.provider, base_url=excluded.base_url, model=excluded.model,
			api_key=CASE WHEN ? THEN NULL WHEN COALESCE(excluded.api_key,'')='' THEN ai_config.api_key ELSE excluded.api_key END,
			updated_at=excluded.updated_at`,
		c.Provider, nullStr(c.BaseURL), c.Model, nullStr(key), time.Now().UTC().Format(time.RFC3339Nano), b2i(c.ClearAPIKey))
	return err
}

// ClearAIConfig removes the stored AI configuration completely.
func (s *Store) ClearAIConfig(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM ai_config WHERE id=1`)
	return err
}

// SaveAIReport inserts a report.
func (s *Store) SaveAIReport(ctx context.Context, r model.AIReport) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO ai_reports (id,preset,provider,model,window_days,generated_at,title,summary,markdown,tokens,latency_ms,error)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		r.ID, r.Preset, r.Provider, r.Model, r.WindowDays, r.GeneratedAt, r.Title, r.Summary, r.Markdown, r.Tokens, r.LatencyMs, nullStr(r.Error))
	return err
}

// ListAIReports returns reports newest first.
func (s *Store) ListAIReports(ctx context.Context) ([]model.AIReport, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,preset,provider,model,window_days,generated_at,title,summary,markdown,tokens,latency_ms,COALESCE(error,'')
		FROM ai_reports ORDER BY generated_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.AIReport{}
	for rows.Next() {
		var r model.AIReport
		if err := rows.Scan(&r.ID, &r.Preset, &r.Provider, &r.Model, &r.WindowDays, &r.GeneratedAt, &r.Title, &r.Summary, &r.Markdown, &r.Tokens, &r.LatencyMs, &r.Error); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeleteAIReport removes a report.
func (s *Store) DeleteAIReport(ctx context.Context, id string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `DELETE FROM ai_reports WHERE id=?`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}
