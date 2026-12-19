package analytics

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"

	"openstrap-local/internal/store"
)

// RawDay is one available raw-telemetry day.
type RawDay struct {
	UTCDay      int64  `json:"utcDay"`
	Date        string `json:"date"`
	OneHzRows   int64  `json:"oneHzRows"`
	RRRows      int64  `json:"rrRows"`
	FromArchive bool   `json:"fromArchive"`
}

// RawRanges is the /raw/ranges payload.
type RawRanges struct {
	HasRaw         bool     `json:"hasRaw"`
	MinTsMs        int64    `json:"minTsMs"`
	MaxTsMs        int64    `json:"maxTsMs"`
	TotalOneHzRows int64    `json:"totalOneHzRows"`
	TotalRRRows    int64    `json:"totalRrRows"`
	Devices        []string `json:"devices"`
	AvailableDays  []RawDay `json:"availableDays"`
}

// RawFieldStat is one field's whole-range statistics.
type RawFieldStat struct {
	Min          *float64 `json:"min"`
	Max          *float64 `json:"max"`
	Mean         *float64 `json:"mean"`
	P50          *float64 `json:"p50"`
	P95          *float64 `json:"p95"`
	NonNullCount int64    `json:"nonNullCount"`
}

// FieldBuckets is one field's bucketed series.
type FieldBuckets struct {
	Min   []any   `json:"min"`
	Max   []any   `json:"max"`
	Mean  []any   `json:"mean"`
	Count []int64 `json:"count"`
}

// RawSeriesResult is the /raw/series payload.
type RawSeriesResult struct {
	Mode      string                   `json:"mode"`
	From      int64                    `json:"from"`
	To        int64                    `json:"to"`
	BucketMs  int64                    `json:"bucketMs"`
	TotalRows int64                    `json:"totalRows"`
	Ts        []int64                  `json:"ts"`
	Raw       map[string][]any         `json:"raw,omitempty"`
	Buckets   map[string]*FieldBuckets `json:"buckets,omitempty"`
	Stats     map[string]*RawFieldStat `json:"stats"`
}

var intFields = map[string]bool{
	"hr": true, "band_sleep_state": true, "step_count": true, "spo2_red_raw": true,
	"spo2_ir_raw": true, "skin_temp_raw": true, "step_cadence": true, "activity_class": true,
	"on_wrist": true, "hr_valid": true, "hr_alt": true, "ambient_raw": true,
	"ts_subsec": true, "counter": true, "rec_ts": true,
}

var floatFields = map[string]bool{
	"skin_temp_c": true, "dyn_accel_g": true, "signal_quality_logvar": true,
	"ax": true, "ay": true, "az": true, "temp_ch2_c": true, "temp_ch3_c": true,
	"dev_rmssd_ms": true, "dev_resp_brpm": true,
}

// DefaultRawFields is the /raw/series default field set.
var DefaultRawFields = []string{"hr", "skin_temp_c", "dyn_accel_g", "signal_quality_logvar", "band_sleep_state", "step_count"}

// ValidField reports whether a field is queryable.
func ValidField(f string) bool { return intFields[f] || floatFields[f] }

// RawRanges computes the available raw window.
func (e *Engine) RawRanges(ctx context.Context, st *store.Store) (*RawRanges, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := &RawRanges{Devices: []string{}, AvailableDays: []RawDay{}}
	onehz, rr, mn, mx, has, err := e.countsLocked(ctx)
	if err != nil {
		return nil, err
	}
	out.TotalOneHzRows, out.TotalRRRows = onehz, rr
	out.HasRaw = has
	out.MinTsMs, out.MaxTsMs = mn, mx
	if !has {
		return out, nil
	}
	devSet := map[string]bool{}
	dayMap := map[int64]*RawDay{}
	if len(e.onehzFiles()) > 0 {
		drows, err := e.db.QueryContext(ctx, `SELECT device_id FROM (SELECT DISTINCT device_id FROM onehz) ORDER BY device_id`)
		if err != nil {
			return nil, err
		}
		for drows.Next() {
			var d string
			if err := drows.Scan(&d); err != nil {
				drows.Close()
				return nil, err
			}
			devSet[d] = true
		}
		drows.Close()
		yrows, err := e.db.QueryContext(ctx, `SELECT utc_day,count(*) FROM onehz GROUP BY utc_day ORDER BY utc_day`)
		if err != nil {
			return nil, err
		}
		for yrows.Next() {
			var day, n int64
			if err := yrows.Scan(&day, &n); err != nil {
				yrows.Close()
				return nil, err
			}
			if dayMap[day] == nil {
				dayMap[day] = &RawDay{UTCDay: day, Date: time.Unix(day*86400, 0).UTC().Format("2006-01-02")}
			}
			dayMap[day].OneHzRows = n
		}
		yrows.Close()
	}
	if len(e.rrFiles()) > 0 {
		drows, err := e.db.QueryContext(ctx, `SELECT DISTINCT device_id FROM rr ORDER BY device_id`)
		if err != nil {
			return nil, err
		}
		for drows.Next() {
			var d string
			if err := drows.Scan(&d); err != nil {
				drows.Close()
				return nil, err
			}
			devSet[d] = true
		}
		drows.Close()
		yrows, err := e.db.QueryContext(ctx, `SELECT utc_day,count(*) FROM rr GROUP BY utc_day ORDER BY utc_day`)
		if err != nil {
			return nil, err
		}
		for yrows.Next() {
			var day, n int64
			if err := yrows.Scan(&day, &n); err != nil {
				yrows.Close()
				return nil, err
			}
			if dayMap[day] == nil {
				dayMap[day] = &RawDay{UTCDay: day, Date: time.Unix(day*86400, 0).UTC().Format("2006-01-02")}
			}
			dayMap[day].RRRows = n
		}
		yrows.Close()
	}
	for d := range devSet {
		out.Devices = append(out.Devices, d)
	}
	sort.Strings(out.Devices)
	rawDays, _ := st.RawDays(ctx)
	days := make([]int64, 0, len(dayMap))
	for d := range dayMap {
		days = append(days, d)
	}
	sort.Slice(days, func(i, j int) bool { return days[i] < days[j] })
	for _, d := range days {
		if meta, ok := rawDays[d]; ok {
			dayMap[d].FromArchive = meta.FromArchive
		}
		out.AvailableDays = append(out.AvailableDays, *dayMap[d])
	}
	return out, nil
}

// HasOneHzOverlap reports whether the 1 Hz Parquet stream has any sample
// within [fromMs, toMs].
func (e *Engine) HasOneHzOverlap(ctx context.Context, fromMs, toMs int64) (bool, error) {
	if fromMs > toMs {
		fromMs, toMs = toMs, fromMs
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.onehzFiles()) == 0 {
		return false, nil
	}
	var one int
	err := e.db.QueryRowContext(ctx, `SELECT 1 FROM onehz WHERE ts_ms BETWEEN ? AND ? LIMIT 1`, fromMs, toMs).Scan(&one)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func (e *Engine) countsLocked(ctx context.Context) (onehzRows, rrRows int64, minTs, maxTs int64, hasRaw bool, err error) {
	var a, b, amin, amax, bmin, bmax sql.NullInt64
	if len(e.onehzFiles()) > 0 {
		if err = e.db.QueryRowContext(ctx, `SELECT count(*),min(ts_ms),max(ts_ms) FROM onehz`).Scan(&a, &amin, &amax); err != nil {
			return
		}
	}
	if len(e.rrFiles()) > 0 {
		if err = e.db.QueryRowContext(ctx, `SELECT count(*),min(ts_ms),max(ts_ms) FROM rr`).Scan(&b, &bmin, &bmax); err != nil {
			return
		}
	}
	onehzRows, rrRows = a.Int64, b.Int64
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
	return
}

func (e *Engine) whereRange(device *string, from, to int64) (string, []any) {
	clause := `ts_ms BETWEEN ? AND ?`
	args := []any{from, to}
	if device != nil {
		clause += ` AND device_id = ?`
		args = append(args, *device)
	}
	return clause, args
}

// chooseBucket picks a human-friendly bucket at least requested ms wide.
func chooseBucket(ms int64) int64 {
	candidates := []int64{1000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 900000, 1800000, 3600000, 7200000, 21600000, 43200000, 86400000}
	for _, c := range candidates {
		if c >= ms {
			return c
		}
	}
	return candidates[len(candidates)-1]
}

// RawSeries answers /raw/series.
func (e *Engine) RawSeries(ctx context.Context, from, to int64, device *string, fields []string, px int) (*RawSeriesResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(fields) == 0 {
		fields = DefaultRawFields
	}
	for _, f := range fields {
		if !ValidField(f) {
			return nil, fmt.Errorf("unknown field %q", f)
		}
	}
	if to < from {
		from, to = to, from
	}
	if px <= 0 {
		px = 4000
	}
	res := &RawSeriesResult{
		Mode: "raw", From: from, To: to, BucketMs: 0,
		Ts: []int64{}, Stats: map[string]*RawFieldStat{},
	}
	if len(e.onehzFiles()) == 0 {
		res.Raw = map[string][]any{}
		for _, f := range fields {
			res.Raw[f] = []any{}
			res.Stats[f] = &RawFieldStat{}
		}
		return res, nil
	}
	clause, args := e.whereRange(device, from, to)
	if err := e.db.QueryRowContext(ctx, `SELECT count(*) FROM onehz WHERE `+clause, args...).Scan(&res.TotalRows); err != nil {
		return nil, err
	}
	span := to - from
	bucket := int64(0)
	if res.TotalRows > int64(px) && span > 0 {
		bucket = chooseBucket(span/int64(px) + 1)
	}
	if bucket == 0 {
		return res, e.rawSeriesRaw(ctx, res, clause, args, fields)
	}
	res.Mode = "bucketed"
	res.BucketMs = bucket
	return res, e.rawSeriesBucketed(ctx, res, clause, args, fields, bucket)
}

func (e *Engine) rawSeriesRaw(ctx context.Context, res *RawSeriesResult, clause string, args []any, fields []string) error {
	sel := []string{"ts_ms"}
	for _, f := range fields {
		sel = append(sel, f)
	}
	q := `SELECT ` + strings.Join(sel, ", ") + ` FROM onehz WHERE ` + clause + ` ORDER BY ts_ms`
	rows, err := e.db.QueryContext(ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	res.Raw = map[string][]any{}
	for _, f := range fields {
		res.Raw[f] = []any{}
	}
	for rows.Next() {
		vals := make([]any, len(sel))
		ptrs := make([]any, len(sel))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		ts, ok := toInt(vals[0])
		if !ok {
			continue
		}
		res.Ts = append(res.Ts, ts)
		for i, f := range fields {
			res.Raw[f] = append(res.Raw[f], coerceField(f, vals[i+1]))
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return e.rawSeriesStats(ctx, res, clause, args, fields)
}

func (e *Engine) rawSeriesBucketed(ctx context.Context, res *RawSeriesResult, clause string, args []any, fields []string, bucket int64) error {
	var sel []string
	sel = append(sel, fmt.Sprintf(`(ts_ms - (ts_ms %% %d)) AS bt`, bucket))
	for _, f := range fields {
		sel = append(sel,
			fmt.Sprintf("min(%s) AS %s__min", f, f),
			fmt.Sprintf("max(%s) AS %s__max", f, f),
			fmt.Sprintf("avg(%s) AS %s__mean", f, f),
			fmt.Sprintf("count(%s) AS %s__count", f, f))
	}
	q := fmt.Sprintf(`SELECT %s FROM onehz WHERE %s GROUP BY bt ORDER BY bt`, strings.Join(sel, ", "), clause)
	rows, err := e.db.QueryContext(ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	res.Buckets = map[string]*FieldBuckets{}
	for _, f := range fields {
		res.Buckets[f] = &FieldBuckets{Min: []any{}, Max: []any{}, Mean: []any{}, Count: []int64{}}
	}
	for rows.Next() {
		vals := make([]any, 1+len(fields)*4)
		ptrs := make([]any, len(vals))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		ts, ok := toInt(vals[0])
		if !ok {
			continue
		}
		res.Ts = append(res.Ts, ts)
		for i, f := range fields {
			b := res.Buckets[f]
			b.Min = append(b.Min, coerceField(f, vals[1+i*4]))
			b.Max = append(b.Max, coerceField(f, vals[2+i*4]))
			m, _ := toFloat(vals[3+i*4])
			if vals[3+i*4] == nil {
				b.Mean = append(b.Mean, nil)
			} else {
				b.Mean = append(b.Mean, m)
			}
			n, _ := toInt(vals[4+i*4])
			b.Count = append(b.Count, n)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return e.rawSeriesStats(ctx, res, clause, args, fields)
}

func (e *Engine) rawSeriesStats(ctx context.Context, res *RawSeriesResult, clause string, args []any, fields []string) error {
	var sel []string
	for _, f := range fields {
		sel = append(sel,
			fmt.Sprintf("min(%s) AS %s__min", f, f),
			fmt.Sprintf("max(%s) AS %s__max", f, f),
			fmt.Sprintf("avg(%s) AS %s__mean", f, f),
			fmt.Sprintf("quantile_cont(%s, 0.5) AS %s__p50", f, f),
			fmt.Sprintf("quantile_cont(%s, 0.95) AS %s__p95", f, f),
			fmt.Sprintf("count(%s) AS %s__n", f, f))
	}
	q := `SELECT ` + strings.Join(sel, ", ") + ` FROM onehz WHERE ` + clause
	vals := make([]any, len(fields)*6)
	ptrs := make([]any, len(vals))
	for i := range vals {
		ptrs[i] = &vals[i]
	}
	if err := e.db.QueryRowContext(ctx, q, args...).Scan(ptrs...); err != nil {
		return err
	}
	for i, f := range fields {
		st := &RawFieldStat{}
		st.Min, _ = toFloatPtr(vals[i*6])
		st.Max, _ = toFloatPtr(vals[i*6+1])
		st.Mean, _ = toFloatPtr(vals[i*6+2])
		st.P50, _ = toFloatPtr(vals[i*6+3])
		st.P95, _ = toFloatPtr(vals[i*6+4])
		st.NonNullCount, _ = toInt(vals[i*6+5])
		res.Stats[f] = st
	}
	return nil
}

// RRBuckets is the bucketed RR payload.
type RRBuckets struct {
	P05   []any   `json:"p05"`
	P50   []any   `json:"p50"`
	P95   []any   `json:"p95"`
	RMSSD []any   `json:"rmssd"`
	Count []int64 `json:"count"`
}

// RRStats is the whole-range RR statistics.
type RRStats struct {
	Count    int64    `json:"count"`
	MeanRrMs *float64 `json:"meanRrMs"`
	RmssdMs  *float64 `json:"rmssdMs"`
	SdnnMs   *float64 `json:"sdnnMs"`
	Pnn50Pct *float64 `json:"pnn50Pct"`
	MinRrMs  *float64 `json:"minRrMs"`
	MaxRrMs  *float64 `json:"maxRrMs"`
}

// RawRRResult is the /raw/rr payload.
type RawRRResult struct {
	Mode     string     `json:"mode"`
	BucketMs int64      `json:"bucketMs"`
	Ts       []int64    `json:"ts"`
	RRMs     []any      `json:"rrMs,omitempty"`
	Buckets  *RRBuckets `json:"buckets,omitempty"`
	Stats    *RRStats   `json:"stats"`
}

// RawRR answers /raw/rr.
func (e *Engine) RawRR(ctx context.Context, from, to int64, device *string, px int) (*RawRRResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if to < from {
		from, to = to, from
	}
	if px <= 0 {
		px = 4000
	}
	res := &RawRRResult{Mode: "beats", Ts: []int64{}, Stats: &RRStats{}}
	if len(e.rrFiles()) == 0 {
		res.RRMs = []any{}
		return res, nil
	}
	clause, args := e.whereRange(device, from, to)
	if err := e.db.QueryRowContext(ctx, `SELECT count(*) FROM rr WHERE `+clause, args...).Scan(&res.Stats.Count); err != nil {
		return nil, err
	}
	span := to - from
	bucket := int64(0)
	if res.Stats.Count > int64(px) && span > 0 {
		bucket = chooseBucket(span/int64(px) + 1)
	}
	if bucket == 0 {
		rows, err := e.db.QueryContext(ctx, `SELECT ts_ms,rr_ms FROM rr WHERE `+clause+` ORDER BY ts_ms,beat_index`, args...)
		if err != nil {
			return nil, err
		}
		res.RRMs = []any{}
		for rows.Next() {
			var ts int64
			var rr sql.NullInt64
			if err := rows.Scan(&ts, &rr); err != nil {
				rows.Close()
				return nil, err
			}
			res.Ts = append(res.Ts, ts)
			if rr.Valid {
				res.RRMs = append(res.RRMs, rr.Int64)
			} else {
				res.RRMs = append(res.RRMs, nil)
			}
		}
		rows.Close()
	} else {
		res.Mode = "bucketed"
		res.BucketMs = bucket
		q := fmt.Sprintf(`WITH src AS (
				SELECT ts_ms, beat_index, rr_ms, (ts_ms - (ts_ms %% %d)) AS bt
				FROM rr WHERE %s
			), w AS (
				SELECT bt, ts_ms, rr_ms,
				       lag(rr_ms) OVER (PARTITION BY bt ORDER BY ts_ms, beat_index) AS prev,
				       lag(ts_ms) OVER (PARTITION BY bt ORDER BY ts_ms, beat_index) AS prevts
				FROM src
			), d AS (
				SELECT bt, rr_ms,
				       CASE WHEN ts_ms - prevts BETWEEN 0 AND 2000
				                 AND rr_ms BETWEEN 300 AND 2000 AND prev BETWEEN 300 AND 2000
				                 AND abs(rr_ms - prev) <= 300
				            THEN rr_ms - prev END AS diff
				FROM w
			)
			SELECT bt, quantile_cont(rr_ms,0.05), quantile_cont(rr_ms,0.5), quantile_cont(rr_ms,0.95),
			       sqrt(avg(diff*diff)), count(*)
			FROM d GROUP BY bt ORDER BY bt`, bucket, clause)
		rows, err := e.db.QueryContext(ctx, q, args...)
		if err != nil {
			return nil, err
		}
		res.Buckets = &RRBuckets{P05: []any{}, P50: []any{}, P95: []any{}, RMSSD: []any{}, Count: []int64{}}
		for rows.Next() {
			var bt sql.NullInt64
			var p05, p50, p95, rmssd sql.NullFloat64
			var n int64
			if err := rows.Scan(&bt, &p05, &p50, &p95, &rmssd, &n); err != nil {
				rows.Close()
				return nil, err
			}
			if bt.Valid {
				res.Ts = append(res.Ts, bt.Int64)
			} else {
				res.Ts = append(res.Ts, 0)
			}
			res.Buckets.P05 = append(res.Buckets.P05, nullF(p05))
			res.Buckets.P50 = append(res.Buckets.P50, nullF(p50))
			res.Buckets.P95 = append(res.Buckets.P95, nullF(p95))
			res.Buckets.RMSSD = append(res.Buckets.RMSSD, nullF(rmssd))
			res.Buckets.Count = append(res.Buckets.Count, n)
		}
		rows.Close()
	}
	return res, e.rrStats(ctx, res, clause, args)
}

func (e *Engine) rrStats(ctx context.Context, res *RawRRResult, clause string, args []any) error {
	q := `WITH w AS (
			SELECT rr_ms, ts_ms,
			       lag(rr_ms) OVER (ORDER BY ts_ms, beat_index) AS prev,
			       lag(ts_ms) OVER (ORDER BY ts_ms, beat_index) AS prevts
			FROM rr WHERE ` + clause + `
		), d AS (
			SELECT rr_ms,
			       CASE WHEN ts_ms - prevts BETWEEN 0 AND 2000
			                 AND rr_ms BETWEEN 300 AND 2000 AND prev BETWEEN 300 AND 2000
			                 AND abs(rr_ms - prev) <= 300
			            THEN rr_ms - prev END AS diff
			FROM w
		)
		SELECT count(*), avg(rr_ms), sqrt(avg(diff*diff)), stddev_samp(rr_ms) FILTER (WHERE rr_ms BETWEEN 300 AND 2000),
		       100.0 * count(*) FILTER (WHERE abs(diff) > 50) / nullif(count(diff),0),
		       min(rr_ms), max(rr_ms)
		FROM d`
	var n sql.NullInt64
	var mean, rmssd, sdnn, pnn, mn, mx sql.NullFloat64
	if err := e.db.QueryRowContext(ctx, q, args...).Scan(&n, &mean, &rmssd, &sdnn, &pnn, &mn, &mx); err != nil {
		return err
	}
	res.Stats.Count = n.Int64
	res.Stats.MeanRrMs = nullFP(mean)
	res.Stats.RmssdMs = nullFP(rmssd)
	res.Stats.SdnnMs = nullFP(sdnn)
	res.Stats.Pnn50Pct = nullFP(pnn)
	res.Stats.MinRrMs = nullFP(mn)
	res.Stats.MaxRrMs = nullFP(mx)
	return nil
}

// TelemetrySummary is the deterministic insight block for raw data.
type TelemetrySummary struct {
	Available        bool     `json:"available"`
	SpanHours        float64  `json:"spanHours"`
	NocturnalHrNadir *float64 `json:"nocturnalHrNadir"`
	MeanRmssdMs      *float64 `json:"meanRmssdMs"`
	SdnnMs           *float64 `json:"sdnnMs"`
	Pnn50Pct         *float64 `json:"pnn50Pct"`
	SkinTempMinC     *float64 `json:"skinTempMinC"`
	SkinTempMaxC     *float64 `json:"skinTempMaxC"`
	SkinTempAvgC     *float64 `json:"skinTempAvgC"`
	GoodSignalPct    *float64 `json:"goodSignalPct"`
	MissingHrPct     *float64 `json:"missingHrPct"`
	BandEventsCount  int64    `json:"bandEventsCount"`
}

// Telemetry computes the raw 1 Hz / RR summary used by the insights engine.
func (e *Engine) Telemetry(ctx context.Context) (*TelemetrySummary, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := &TelemetrySummary{}
	if len(e.onehzFiles()) == 0 && len(e.rrFiles()) == 0 {
		return out, nil
	}
	out.Available = true
	if len(e.onehzFiles()) > 0 {
		var mnHr, noct, smin, smax, savg, good, missing sql.NullFloat64
		var minTs, maxTs sql.NullInt64
		q := `SELECT min(hr),
			min(hr) FILTER (WHERE extract(hour FROM to_timestamp(ts_ms/1000.0)) >= 22
			                 OR extract(hour FROM to_timestamp(ts_ms/1000.0)) < 6),
			min(skin_temp_c), max(skin_temp_c), avg(skin_temp_c),
			100.0 * count(*) FILTER (WHERE signal_quality_logvar <= -2.0) / nullif(count(signal_quality_logvar),0),
			100.0 * count(*) FILTER (WHERE hr IS NULL) / nullif(count(*),0),
			min(ts_ms), max(ts_ms)
			FROM onehz`
		if err := e.db.QueryRowContext(ctx, q).Scan(&mnHr, &noct, &smin, &smax, &savg, &good, &missing, &minTs, &maxTs); err != nil {
			return nil, err
		}
		out.NocturnalHrNadir = nullFP(noct)
		if out.NocturnalHrNadir == nil {
			out.NocturnalHrNadir = nullFP(mnHr)
		}
		out.SkinTempMinC = nullFP(smin)
		out.SkinTempMaxC = nullFP(smax)
		out.SkinTempAvgC = nullFP(savg)
		out.GoodSignalPct = nullFP(good)
		out.MissingHrPct = nullFP(missing)
		if minTs.Valid && maxTs.Valid {
			out.SpanHours = float64(maxTs.Int64-minTs.Int64) / 3600000.0
		}
	}
	if len(e.rrFiles()) > 0 {
		var rmssd, sdnn, pnn sql.NullFloat64
		q := `WITH w AS (
				SELECT rr_ms, ts_ms,
				       lag(rr_ms) OVER (ORDER BY ts_ms, beat_index) AS prev,
				       lag(ts_ms) OVER (ORDER BY ts_ms, beat_index) AS prevts
				FROM rr
			), d AS (
				SELECT rr_ms,
				       CASE WHEN ts_ms - prevts BETWEEN 0 AND 2000
				                  AND rr_ms BETWEEN 300 AND 2000 AND prev BETWEEN 300 AND 2000
				                  AND abs(rr_ms - prev) <= 300
				             THEN rr_ms - prev END AS diff
				FROM w
			)
			SELECT sqrt(avg(diff*diff)), stddev_samp(rr_ms) FILTER (WHERE rr_ms BETWEEN 300 AND 2000),
			       100.0 * count(*) FILTER (WHERE abs(diff) > 50) / nullif(count(diff),0)
			FROM d`
		if err := e.db.QueryRowContext(ctx, q).Scan(&rmssd, &sdnn, &pnn); err != nil {
			return nil, err
		}
		out.MeanRmssdMs = nullFP(rmssd)
		out.SdnnMs = nullFP(sdnn)
		out.Pnn50Pct = nullFP(pnn)
	}
	return out, nil
}

func nullF(v sql.NullFloat64) any {
	if v.Valid {
		return v.Float64
	}
	return nil
}

func nullFP(v sql.NullFloat64) *float64 {
	if v.Valid {
		x := v.Float64
		return &x
	}
	return nil
}

func toInt(v any) (int64, bool) {
	switch x := v.(type) {
	case int64:
		return x, true
	case int32:
		return int64(x), true
	case int:
		return int64(x), true
	case float64:
		return int64(x), true
	}
	return 0, false
}

func toFloat(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case float32:
		return float64(x), true
	case int64:
		return float64(x), true
	case int32:
		return float64(x), true
	case int:
		return float64(x), true
	}
	return 0, false
}

func toFloatPtr(v any) (*float64, bool) {
	f, ok := toFloat(v)
	if !ok {
		return nil, false
	}
	return &f, true
}

func coerceField(field string, v any) any {
	if v == nil {
		return nil
	}
	if intFields[field] {
		if i, ok := toInt(v); ok {
			return i
		}
	}
	if f, ok := toFloat(v); ok {
		return f
	}
	return v
}
