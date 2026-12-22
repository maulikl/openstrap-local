package analytics

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	duckdb "github.com/duckdb/duckdb-go/v2"
)

// OneHzRow is one decoded 1 Hz sample. Every nullable column is a pointer so a
// SQL NULL survives into Parquet as NULL.
type OneHzRow struct {
	DeviceID            string
	TsMs                int64
	RecTs               int64
	Counter             *int64
	Hr                  *int64
	Ax                  *float64
	Ay                  *float64
	Az                  *float64
	Spo2RedRaw          *int64
	Spo2IrRaw           *int64
	SkinTempRaw         *int64
	StepCount           *int64
	StepCadence         *int64
	ActivityClass       *int64
	SkinTempC           *float64
	OnWrist             *int64
	HrValid             *int64
	HrAlt               *int64
	AmbientRaw          *int64
	DeviceFamily        string
	Source              string
	TempCh2C            *float64
	TempCh3C            *float64
	SignalQualityLogvar *float64
	DynAccelG           *float64
	TsSubsec            *int64
	BandSleepState      *int64
	DevRmssdMs          *float64
	DevRespBrpm         *float64
	UTCDay              int64
}

// RRRow is one beat interval.
type RRRow struct {
	DeviceID     string
	TsMs         int64
	RecTs        int64
	BeatIndex    int64
	RRTSMs       *int64
	RRMs         *int64
	DeviceFamily string
	Source       string
	BeatTSMs     *int64
	UTCDay       int64
}

// PartitionKey identifies one device/day Parquet partition.
type PartitionKey struct {
	DeviceID string
	UTCDay   int64
	Date     string
}

// PartitionFor derives the UTC-day partition for a timestamp.
func PartitionFor(deviceID string, tsMs int64) PartitionKey {
	t := time.UnixMilli(tsMs).UTC()
	return PartitionKey{DeviceID: deviceID, UTCDay: tsMs / 86400000, Date: t.Format("2006-01-02")}
}

const onehzCols = `device_id, ts_ms, rec_ts, counter, hr, ax, ay, az, spo2_red_raw, spo2_ir_raw,
	skin_temp_raw, step_count, step_cadence, activity_class, skin_temp_c, on_wrist, hr_valid,
	hr_alt, ambient_raw, device_family, source, temp_ch2_c, temp_ch3_c, signal_quality_logvar,
	dyn_accel_g, ts_subsec, band_sleep_state, dev_rmssd_ms, dev_resp_brpm, utc_day`

const rrCols = `device_id, ts_ms, rec_ts, beat_index, rr_ts_ms, rr_ms, device_family, source, beat_ts_ms, utc_day`

func safeSeg(s string) string {
	if s == "" {
		return ""
	}
	return url.PathEscape(s)
}

func partitionDir(kind string, k PartitionKey) string {
	return filepath.Join(kind, "device_id="+safeSeg(k.DeviceID), "utc_day="+k.Date)
}

// WriteOneHzPartitions merges incoming rows into the per-device/day Parquet
// partitions and recomputes the 1-minute rollup for each touched partition.
func (e *Engine) WriteOneHzPartitions(ctx context.Context, parts map[PartitionKey][]OneHzRow) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	keys := make([]PartitionKey, 0, len(parts))
	for k := range parts {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].DeviceID != keys[j].DeviceID {
			return keys[i].DeviceID < keys[j].DeviceID
		}
		return keys[i].UTCDay < keys[j].UTCDay
	})
	total := 0
	for _, k := range keys {
		rows := parts[k]
		if len(rows) == 0 {
			continue
		}
		total += len(rows)
		if err := e.writeOneHzPartition(ctx, k, rows); err != nil {
			return total, err
		}
	}
	if total > 0 {
		if err := e.refreshViewsLocked(ctx); err != nil {
			return total, err
		}
	}
	return total, nil
}

func (e *Engine) writeOneHzPartition(ctx context.Context, k PartitionKey, rows []OneHzRow) error {
	if _, err := e.db.ExecContext(ctx, `DROP TABLE IF EXISTS stage_onehz`); err != nil {
		return err
	}
	if _, err := e.db.ExecContext(ctx, `CREATE TABLE stage_onehz (
		device_id TEXT, ts_ms BIGINT, rec_ts BIGINT, counter BIGINT, hr INTEGER,
		ax DOUBLE, ay DOUBLE, az DOUBLE, spo2_red_raw INTEGER, spo2_ir_raw INTEGER,
		skin_temp_raw INTEGER, step_count INTEGER, step_cadence INTEGER, activity_class INTEGER,
		skin_temp_c DOUBLE, on_wrist INTEGER, hr_valid INTEGER, hr_alt INTEGER, ambient_raw INTEGER,
		device_family TEXT, source TEXT, temp_ch2_c DOUBLE, temp_ch3_c DOUBLE,
		signal_quality_logvar DOUBLE, dyn_accel_g DOUBLE, ts_subsec INTEGER,
		band_sleep_state INTEGER, dev_rmssd_ms DOUBLE, dev_resp_brpm DOUBLE, utc_day INTEGER)`); err != nil {
		return err
	}
	defer func() {
		cctx := context.WithoutCancel(ctx)
		_, _ = e.db.ExecContext(cctx, `DROP TABLE IF EXISTS stage_onehz`)
		_, _ = e.db.ExecContext(cctx, `DROP TABLE IF EXISTS merged_onehz`)
	}()
	if err := e.appendOneHz(ctx, rows); err != nil {
		return err
	}
	dir := partitionDir(filepath.Join(e.dataDir, "parquet", "onehz"), k)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	existing := filepath.Join(dir, "data.parquet")
	mergeSQL := fmt.Sprintf(`CREATE OR REPLACE TABLE merged_onehz AS SELECT %s FROM stage_onehz`, onehzCols)
	if fileExists(existing) {
		mergeSQL = fmt.Sprintf(`CREATE OR REPLACE TABLE merged_onehz AS
			SELECT %s FROM stage_onehz
			UNION ALL
			SELECT %s FROM read_parquet(%s, union_by_name=true, hive_partitioning=false) p
			WHERE NOT EXISTS (SELECT 1 FROM stage_onehz s WHERE s.device_id=p.device_id AND s.ts_ms=p.ts_ms)`,
			onehzCols, onehzCols, sqlString(existing))
	}
	if _, err := e.db.ExecContext(ctx, mergeSQL); err != nil {
		return err
	}
	if err := e.copyTableToParquet(ctx, `SELECT `+onehzCols+` FROM merged_onehz ORDER BY ts_ms`, existing); err != nil {
		return err
	}
	// Rollup is recomputed from the full merged partition, so it always
	// reflects every upload.
	rollupDir := partitionDir(filepath.Join(e.dataDir, "parquet", "rollups", "one_min"), k)
	if err := os.MkdirAll(rollupDir, 0o755); err != nil {
		return err
	}
	rollupSQL := `SELECT device_id, utc_day,
		ts_ms - (ts_ms % 60000) AS minute_ts_ms,
		min(hr) AS hr_min, max(hr) AS hr_max, avg(hr) AS hr_mean, count(hr) AS hr_count,
		min(skin_temp_c) AS skin_temp_min, max(skin_temp_c) AS skin_temp_max,
		avg(skin_temp_c) AS skin_temp_mean, count(skin_temp_c) AS skin_temp_count,
		avg(dyn_accel_g) AS dyn_accel_mean, max(dyn_accel_g) AS dyn_accel_max,
		avg(signal_quality_logvar) AS signal_quality_mean,
		arg_max(step_count, ts_ms) AS steps_last,
		arg_max(band_sleep_state, ts_ms) AS sleep_state_last
		FROM merged_onehz GROUP BY 1,2,3 ORDER BY 3`
	if err := e.copyTableToParquet(ctx, rollupSQL, filepath.Join(rollupDir, "data.parquet")); err != nil {
		return err
	}
	return nil
}

// WriteRRPartitions merges incoming beat intervals into Parquet.
func (e *Engine) WriteRRPartitions(ctx context.Context, parts map[PartitionKey][]RRRow) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	keys := make([]PartitionKey, 0, len(parts))
	for k := range parts {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].DeviceID != keys[j].DeviceID {
			return keys[i].DeviceID < keys[j].DeviceID
		}
		return keys[i].UTCDay < keys[j].UTCDay
	})
	total := 0
	for _, k := range keys {
		rows := parts[k]
		if len(rows) == 0 {
			continue
		}
		total += len(rows)
		if err := e.writeRRPartition(ctx, k, rows); err != nil {
			return total, err
		}
	}
	if total > 0 {
		if err := e.refreshViewsLocked(ctx); err != nil {
			return total, err
		}
	}
	return total, nil
}

func (e *Engine) writeRRPartition(ctx context.Context, k PartitionKey, rows []RRRow) error {
	if _, err := e.db.ExecContext(ctx, `DROP TABLE IF EXISTS stage_rr`); err != nil {
		return err
	}
	if _, err := e.db.ExecContext(ctx, `CREATE TABLE stage_rr (
		device_id TEXT, ts_ms BIGINT, rec_ts BIGINT, beat_index INTEGER, rr_ts_ms BIGINT,
		rr_ms INTEGER, device_family TEXT, source TEXT, beat_ts_ms BIGINT, utc_day INTEGER)`); err != nil {
		return err
	}
	defer func() {
		cctx := context.WithoutCancel(ctx)
		_, _ = e.db.ExecContext(cctx, `DROP TABLE IF EXISTS stage_rr`)
		_, _ = e.db.ExecContext(cctx, `DROP TABLE IF EXISTS merged_rr`)
	}()
	if err := e.appendRR(ctx, rows); err != nil {
		return err
	}
	dir := partitionDir(filepath.Join(e.dataDir, "parquet", "rr"), k)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	existing := filepath.Join(dir, "data.parquet")
	mergeSQL := fmt.Sprintf(`CREATE OR REPLACE TABLE merged_rr AS SELECT %s FROM stage_rr`, rrCols)
	if fileExists(existing) {
		mergeSQL = fmt.Sprintf(`CREATE OR REPLACE TABLE merged_rr AS
			SELECT %s FROM stage_rr
			UNION ALL
			SELECT %s FROM read_parquet(%s, union_by_name=true, hive_partitioning=false) p
			WHERE NOT EXISTS (SELECT 1 FROM stage_rr s
				WHERE s.device_id=p.device_id AND s.ts_ms=p.ts_ms AND s.beat_index=p.beat_index)`,
			rrCols, rrCols, sqlString(existing))
	}
	if _, err := e.db.ExecContext(ctx, mergeSQL); err != nil {
		return err
	}
	if err := e.copyTableToParquet(ctx, `SELECT `+rrCols+` FROM merged_rr ORDER BY ts_ms, beat_index`, existing); err != nil {
		return err
	}
	return nil
}

func (e *Engine) appendOneHz(ctx context.Context, rows []OneHzRow) error {
	return e.withAppender(ctx, "stage_onehz", func(app *duckdb.Appender) error {
		for _, r := range rows {
			vals := []driver.Value{
				r.DeviceID, r.TsMs, r.RecTs, pv(r.Counter), pv(r.Hr), pv(r.Ax), pv(r.Ay), pv(r.Az),
				pv(r.Spo2RedRaw), pv(r.Spo2IrRaw), pv(r.SkinTempRaw), pv(r.StepCount), pv(r.StepCadence),
				pv(r.ActivityClass), pv(r.SkinTempC), pv(r.OnWrist), pv(r.HrValid), pv(r.HrAlt),
				pv(r.AmbientRaw), r.DeviceFamily, r.Source, pv(r.TempCh2C), pv(r.TempCh3C),
				pv(r.SignalQualityLogvar), pv(r.DynAccelG), pv(r.TsSubsec), pv(r.BandSleepState),
				pv(r.DevRmssdMs), pv(r.DevRespBrpm), r.UTCDay,
			}
			if err := app.AppendRow(vals...); err != nil {
				return err
			}
		}
		return nil
	})
}

func (e *Engine) appendRR(ctx context.Context, rows []RRRow) error {
	return e.withAppender(ctx, "stage_rr", func(app *duckdb.Appender) error {
		for _, r := range rows {
			vals := []driver.Value{
				r.DeviceID, r.TsMs, r.RecTs, r.BeatIndex, pv(r.RRTSMs), pv(r.RRMs),
				r.DeviceFamily, r.Source, pv(r.BeatTSMs), r.UTCDay,
			}
			if err := app.AppendRow(vals...); err != nil {
				return err
			}
		}
		return nil
	})
}

func (e *Engine) withAppender(ctx context.Context, table string, fn func(*duckdb.Appender) error) error {
	conn, err := e.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	return conn.Raw(func(dc any) error {
		app, err := duckdb.NewAppender(dc.(driver.Conn), "", "main", table)
		if err != nil {
			return err
		}
		if err := fn(app); err != nil {
			app.Close()
			return err
		}
		if err := app.Flush(); err != nil {
			app.Close()
			return err
		}
		return app.Close()
	})
}

func (e *Engine) copyTableToParquet(ctx context.Context, selectSQL, finalPath string) error {
	tmp, err := os.CreateTemp(filepath.Join(e.dataDir, "tmp"), "part-*.parquet")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	tmp.Close()
	os.Remove(tmpPath)
	q := fmt.Sprintf(`COPY (%s) TO %s (FORMAT PARQUET, COMPRESSION ZSTD)`, selectSQL, sqlString(tmpPath))
	if _, err := e.db.ExecContext(ctx, q); err != nil {
		os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, finalPath); err != nil {
		os.Remove(tmpPath)
		return err
	}
	return nil
}

func pv[T any](p *T) any {
	if p == nil {
		return nil
	}
	return *p
}

func fileExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

// Counts returns the total 1 Hz and RR row counts and the raw time range.
func (e *Engine) Counts(ctx context.Context) (onehzRows, rrRows int64, minTs, maxTs int64, hasRaw bool, err error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	var a, b sql.NullInt64
	var amin, amax, bmin, bmax sql.NullInt64
	if len(e.onehzFiles()) > 0 {
		if err := e.db.QueryRowContext(ctx, `SELECT count(*),min(ts_ms),max(ts_ms) FROM onehz`).Scan(&a, &amin, &amax); err != nil {
			return 0, 0, 0, 0, false, err
		}
	}
	if len(e.rrFiles()) > 0 {
		if err := e.db.QueryRowContext(ctx, `SELECT count(*),min(ts_ms),max(ts_ms) FROM rr`).Scan(&b, &bmin, &bmax); err != nil {
			return 0, 0, 0, 0, false, err
		}
	}
	onehzRows = a.Int64
	rrRows = b.Int64
	if amin.Valid || bmin.Valid {
		minTs = amin.Int64
		if bmin.Valid && (!amin.Valid || bmin.Int64 < minTs) {
			minTs = bmin.Int64
		}
		maxTs = amax.Int64
		if bmax.Valid && (!amax.Valid || bmax.Int64 > maxTs) {
			maxTs = bmax.Int64
		}
		hasRaw = true
	}
	return onehzRows, rrRows, minTs, maxTs, hasRaw, nil
}

// ParquetBytes sums the on-disk Parquet size.
func (e *Engine) ParquetBytes() int64 {
	var total int64
	for _, dir := range []string{
		filepath.Join(e.dataDir, "parquet", "onehz"),
		filepath.Join(e.dataDir, "parquet", "rr"),
		filepath.Join(e.dataDir, "parquet", "rollups", "one_min"),
	} {
		_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
			if err == nil && !d.IsDir() && strings.HasSuffix(strings.ToLower(d.Name()), ".parquet") {
				if info, e2 := d.Info(); e2 == nil {
					total += info.Size()
				}
			}
			return nil
		})
	}
	return total
}
