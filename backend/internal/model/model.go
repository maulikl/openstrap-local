// Package model holds the JSON shapes and domain rows shared by the store,
// insights engine and HTTP API. Every nullable measurement is represented as
// *float64 / *int64 so it serialises as JSON null instead of 0 — the honesty
// invariant the whole product is built on.
package model

// CanonicalMetrics is the metric set exposed in DaySummary.metrics and in the
// overview baselines/deltas. Order is the API presentation order.
var CanonicalMetrics = []string{
	"readiness", "rmssd", "rhr", "strain", "tst_min", "efficiency", "resp_rate", "spo2", "calories_total",
}

// DayMetrics is the metrics object on a DaySummary. Missing values are null.
type DayMetrics struct {
	Readiness     *float64 `json:"readiness"`
	RMSSD         *float64 `json:"rmssd"`
	RHR           *float64 `json:"rhr"`
	Strain        *float64 `json:"strain"`
	TSTMin        *float64 `json:"tst_min"`
	Efficiency    *float64 `json:"efficiency"`
	RespRate      *float64 `json:"resp_rate"`
	SpO2          *float64 `json:"spo2"`
	CaloriesTotal *float64 `json:"calories_total"`
}

// DaySummary is one row in /overview.recentDays and /trends.days.
type DaySummary struct {
	Date         string     `json:"date"`
	Source       string     `json:"source"`
	DeviceFamily string     `json:"deviceFamily"`
	AlgoVersion  int64      `json:"algoVersion"`
	Imported     bool       `json:"imported"`
	Finalized    bool       `json:"finalized"`
	Partial      bool       `json:"-"`
	Skipped      bool       `json:"-"`
	Metrics      DayMetrics `json:"metrics"`
}

// DayPoint is the internal, full-resolution view of one daily row. Metrics
// carries every metric_series key present for the day (never imputed).
type DayPoint struct {
	Date         string
	Source       string
	DeviceFamily string
	AlgoVersion  int64
	Imported     bool
	Finalized    bool
	Partial      bool
	Skipped      bool
	Metrics      map[string]*float64
}

// Get returns a metric value, or nil.
func (d DayPoint) Get(key string) *float64 {
	if d.Metrics == nil {
		return nil
	}
	return d.Metrics[key]
}

// MetricsFor returns a DayMetrics projection of the canonical keys.
func (d DayPoint) MetricsFor() DayMetrics {
	return DayMetrics{
		Readiness:     d.Get("readiness"),
		RMSSD:         d.Get("rmssd"),
		RHR:           d.Get("rhr"),
		Strain:        d.Get("strain"),
		TSTMin:        d.Get("tst_min"),
		Efficiency:    d.Get("efficiency"),
		RespRate:      d.Get("resp_rate"),
		SpO2:          d.Get("spo2"),
		CaloriesTotal: d.Get("calories_total"),
	}
}

// ToSummary projects a DayPoint to the API DaySummary.
func (d DayPoint) ToSummary() DaySummary {
	return DaySummary{
		Date:         d.Date,
		Source:       d.Source,
		DeviceFamily: d.DeviceFamily,
		AlgoVersion:  d.AlgoVersion,
		Imported:     d.Imported,
		Finalized:    d.Finalized,
		Partial:      d.Partial,
		Skipped:      d.Skipped,
		Metrics:      d.MetricsFor(),
	}
}

// SessionRow is the API shape of a workout. DB start_ts/end_ts are Unix
// seconds; the API exposes milliseconds.
type SessionRow struct {
	ID          string   `json:"id"`
	Date        string   `json:"date"`
	StartTsMs   int64    `json:"startTsMs"`
	EndTsMs     *int64   `json:"endTsMs"`
	Type        string   `json:"type"`
	Status      string   `json:"status"`
	DurationMin *float64 `json:"durationMin"`
	Strain      *float64 `json:"strain"`
	Calories    *float64 `json:"calories"`
	MaxHr       *float64 `json:"maxHr"`
	AvgHr       *float64 `json:"avgHr"`
	Source      string   `json:"source"`
}

// Session is the internal session row with both raw seconds and derived data.
type Session struct {
	ID             string
	StartTs        int64 // Unix seconds
	EndTs          *int64
	Type           string
	Status         string
	DurationMin    *float64
	Strain         *float64
	Calories       *float64
	MaxHr          *float64
	AvgHr          *float64
	Source         string
	DeviceFamily   string
	ZoneMinJSON    string
	Steps          *int64
	HRR            *float64
	Private        bool
	EndFabricated  bool
	CreatedAt      int64
	VO2MaxEstimate *float64
	RPE            *float64
}

// Snapshot describes an ingested database snapshot.
type Snapshot struct {
	ID            string `json:"id"`
	Filename      string `json:"filename"`
	SHA256        string `json:"sha256"`
	Bytes         int64  `json:"bytes"`
	SchemaVersion int64  `json:"schemaVersion"`
	CreatedAt     string `json:"createdAt"`
	IngestedAt    string `json:"-"`
	Path          string `json:"-"`
	StatsJSON     string `json:"-"`
}

// UploadStats is the per-upload work report.
type UploadStats struct {
	DaysUpserted          int   `json:"daysUpserted"`
	SessionsUpserted      int   `json:"sessionsUpserted"`
	OneHzRows             int   `json:"oneHzRows"`
	RRRows                int   `json:"rrRows"`
	ArchiveBucketsDecoded int   `json:"archiveBucketsDecoded"`
	QuarantinedBuckets    int   `json:"quarantinedBuckets"`
	DurationMs            int64 `json:"durationMs"`
}

// UploadRun is one POST/GET upload entry.
type UploadRun struct {
	UploadID      string      `json:"uploadId"`
	SnapshotID    string      `json:"-"`
	Status        string      `json:"status"`
	Filename      string      `json:"filename"`
	SHA256        string      `json:"sha256"`
	Bytes         int64       `json:"bytes"`
	SchemaVersion int64       `json:"schemaVersion"`
	Duplicate     bool        `json:"duplicate"`
	Stats         UploadStats `json:"stats"`
	CreatedAt     string      `json:"createdAt"`
	Error         string      `json:"error,omitempty"`
}

// Counts is the /status counts block.
type Counts struct {
	Days               int `json:"days"`
	NativeDays         int `json:"nativeDays"`
	ImportedDays       int `json:"importedDays"`
	Sessions           int `json:"sessions"`
	OneHzRows          int `json:"oneHzRows"`
	RRRows             int `json:"rrRows"`
	ArchiveBuckets     int `json:"archiveBuckets"`
	BatteryRows        int `json:"batteryRows"`
	BandEvents         int `json:"bandEvents"`
	RawFrames          int `json:"rawFrames"`
	QuarantinedBuckets int `json:"quarantinedBuckets"`
}

// DateRange is a min/max date pair.
type DateRange struct {
	Min string `json:"min,omitempty"`
	Max string `json:"max,omitempty"`
}

// TsRange is a min/max epoch-ms pair.
type TsRange struct {
	MinTsMs int64 `json:"minTsMs"`
	MaxTsMs int64 `json:"maxTsMs"`
}

// DateRanges is the /status dateRanges block.
type DateRanges struct {
	Daily    DateRange `json:"daily"`
	OneHz    TsRange   `json:"oneHz"`
	Sessions *TsRange  `json:"sessions"`
}

// Storage is the /status storage block.
type Storage struct {
	SnapshotsBytes int64 `json:"snapshotsBytes"`
	ParquetBytes   int64 `json:"parquetBytes"`
	MetaBytes      int64 `json:"metaBytes"`
}

// StatusResponse is the full GET /api/v1/status payload.
type StatusResponse struct {
	HasData        bool       `json:"hasData"`
	LatestSnapshot *Snapshot  `json:"latestSnapshot"`
	Counts         Counts     `json:"counts"`
	DateRanges     DateRanges `json:"dateRanges"`
	Storage        Storage    `json:"storage"`
	AlgoVersions   []int64    `json:"algoVersions"`
	SchemaVersion  int64      `json:"schemaVersion"`
	InboxPath      string     `json:"inboxPath"`
}

// AIConfig is the public (secret-free) AI configuration.
type AIConfig struct {
	Configured bool   `json:"configured"`
	Provider   string `json:"provider"`
	BaseURL    string `json:"baseUrl"`
	Model      string `json:"model"`
	HasAPIKey  bool   `json:"hasApiKey"`
}

// AIReport is a persisted analysis report.
type AIReport struct {
	ID          string `json:"id"`
	Preset      string `json:"preset"`
	Provider    string `json:"provider"`
	Model       string `json:"model"`
	WindowDays  int    `json:"windowDays"`
	GeneratedAt string `json:"generatedAt"`
	Title       string `json:"title"`
	Summary     string `json:"summary"`
	Markdown    string `json:"markdown"`
	Tokens      int    `json:"tokens"`
	LatencyMs   int64  `json:"latencyMs"`
	Error       string `json:"error,omitempty"`
}
