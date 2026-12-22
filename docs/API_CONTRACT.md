# OpenStrap Local — API & Architecture Contract

Base URL: `/api/v1` (served by the Go server alongside the built TypeScript SPA at `/`).

## Conventions

- Timestamps in daily APIs use local physiological `YYYY-MM-DD` strings (`day_id` / `date`).
- Timestamps in raw 1 Hz / RR / band telemetry APIs use Unix **epoch milliseconds** (`tsMs`, `from`, `to`). Server timestamps such as `generatedAt` and `createdAt` use RFC 3339 strings.
- Missing measurements are **always JSON `null`**, never `0` (preserving OpenStrap honesty semantics). This applies to both top-level fields and metric values.
- `device_id` `""` (empty string) is the primary band; never coerce to `null`.
- Provenance (`source`, `deviceFamily`, `algoVersion`, `imported`, `finalized`) is preserved on daily responses so UI charts can display seams between `whoop_export` and native `band` data.
- **Empty collections are JSON arrays `[]`, never `null`.** Deterministic insight arrays in particular (`cards`, `acwr.series`, `anomalies`, `correlations`, `weekdayPatterns`, `workoutImpacts`, `sleepArchitecture.trend`, and nested anomaly `signals`) are always `[]` when empty, including with no imported data. Intentionally nullable object/range fields (e.g. `latestSnapshot`, `dateRanges.sessions`, `latestDay`, `acwr.current`) are documented below.

## Authentication, CORS & Errors

### Optional `AUTH_TOKEN`

Authentication is disabled when `AUTH_TOKEN` is blank (default for local ease of use). When `AUTH_TOKEN` is set in the server environment:

- Every `/api/v1/*` endpoint **except `GET /api/v1/health`** requires one of:
  - `Authorization: Bearer <token>`
  - `X-API-Key: <token>`
- Missing or invalid credentials return `401 Unauthorized` with the standard error envelope.
- `GET /api/v1/health` remains unauthenticated for container healthchecks and reports `"authRequired": true`; when no token is configured it reports `"authRequired": false`.
- The token is read from the environment only and is never stored in `meta.sqlite`.

### Optional `CORS_ORIGINS`

- `CORS_ORIGINS` is a comma-separated allowlist of browser origins (for example `https://openstrap.tailnet.ts.net,http://localhost:5173`).
- When set, only listed origins are allowed by CORS; `OPTIONS` preflight requests return `204 No Content` and advertise `Authorization` and `X-API-Key` among allowed headers.
- Leave blank for local same-origin use. The default single-origin local setup does not require CORS configuration. Do not expose a wildcard origin on an untrusted network.

### Standard Error Envelope & Status Codes

All API errors return a JSON object with a single string `error` field:

```json
{ "error": "human-readable description" }
```

| Status | Meaning | Typical causes |
| --- | --- | --- |
| `400 Bad Request` | Invalid request input or rejected operation. | Malformed JSON, missing `file` multipart field, empty file, invalid `date` format, unknown raw field, invalid AI provider/preset/config, rejected SQL/export format, file that is not a valid SQLite/`.db.gz` export. |
| `401 Unauthorized` | Missing or invalid credentials. | `AUTH_TOKEN` is configured and neither `Authorization: Bearer` nor `X-API-Key` matched. |
| `404 Not Found` | Resource or API route not found. | Unknown `/api/v1/*` route, no day result for `GET /days/{date}`, unknown session ID, unknown AI report ID. |
| `413 Payload Too Large` | Upload exceeds the size limit. | `POST /uploads` file larger than 2 GB. |
| `500 Internal Server Error` | Unexpected server-side failure. | Storage/DuckDB/filesystem error or recovered panic; the message is generic for panics and no internal details are returned. |

Successful JSON responses use `Content-Type: application/json; charset=utf-8`. File exports return their own media types (see SQL Workbench).

---

## System & Uploads

### `GET /api/v1/health`

Unauthenticated liveness/readiness probe.

```json
{
  "ok": true,
  "version": "0.2.0",
  "hasData": true,
  "duckdbReady": true,
  "authRequired": false
}
```

- `version` is stamped at build time via `-ldflags "-X main.version=..."`.
- `hasData` is `true` when daily results or raw telemetry exist.
- `authRequired` is `true` iff `AUTH_TOKEN` is configured.

### `GET /api/v1/status`

```json
{
  "hasData": true,
  "latestSnapshot": {
    "id": "...",
    "filename": "openstrap-edge.db.gz",
    "sha256": "...",
    "bytes": 45625344,
    "schemaVersion": 62,
    "createdAt": "..."
  },
  "counts": {
    "days": 292,
    "nativeDays": 2,
    "importedDays": 290,
    "sessions": 254,
    "oneHzRows": 135910,
    "rrRows": 78123,
    "archiveBuckets": 0,
    "batteryRows": 501,
    "bandEvents": 1501,
    "rawFrames": 4378,
    "quarantinedBuckets": 0
  },
  "dateRanges": {
    "daily": { "min": "2026-02-19", "max": "2026-12-09" },
    "oneHz": { "minTsMs": 1796698037000, "maxTsMs": 1796836003000 },
    "sessions": { "minTsMs": 1771698164000, "maxTsMs": 1796601116000 }
  },
  "storage": { "snapshotsBytes": 0, "parquetBytes": 0, "metaBytes": 0 },
  "algoVersions": [141],
  "schemaVersion": 62,
  "inboxPath": "/data/inbox"
}
```

- `latestSnapshot` is `null` when nothing has been uploaded.
- `dateRanges.sessions` is **nullable**: it is `null` when no sessions exist (never the zero range `{ minTsMs: 0, maxTsMs: 0 }`). It is `{ minTsMs, maxTsMs }` only when at least one session is present.
- `algoVersions` is `[]` when none are known; integer counts are `0` when empty.
- `inboxPath` is the absolute path scanned for auto-ingest (e.g. `/data/inbox`).

### `UploadRun` shape

Returned by `POST /api/v1/uploads`, stored in `GET /api/v1/uploads`, and included in `POST /api/v1/uploads/scan-inbox`:

```json
{
  "uploadId": "up_...",
  "status": "done",
  "filename": "openstrap-edge.db.gz",
  "sha256": "...",
  "bytes": 45625344,
  "schemaVersion": 62,
  "duplicate": false,
  "stats": {
    "daysUpserted": 292,
    "sessionsUpserted": 254,
    "oneHzRows": 135910,
    "rrRows": 78123,
    "archiveBucketsDecoded": 0,
    "quarantinedBuckets": 0,
    "durationMs": 5123
  },
  "error": "",
  "diff": {
    "previousSnapshotId": "snap_prev",
    "newDays": 2,
    "updatedDays": 4,
    "newDaysMin": "2026-12-08",
    "newDaysMax": "2026-12-09",
    "newSessions": 2,
    "newOneHzRows": 172800,
    "newRRRows": 86400,
    "newSeams": ["2026-12-09"],
    "totalDaysAfter": 294,
    "totalSessionsAfter": 256
  },
  "createdAt": "2026-12-09T18:30:00Z"
}
```

- `status` is one of `done`, `duplicate`, `processing`, or `failed`.
- `duplicate` is `true` when the SHA-256 matched an already-ingested snapshot (unless `force=true`).
- `diff` (`UploadDiff`) is present on successful ingestions and records what changed versus the pre-ingest state (new/updated days, new sessions/telemetry rows, new provenance seam dates, and post-ingest totals).
- `error` carries the failure/rejection detail for failed upload or inbox runs; it is empty or omitted on success. API-level validation failures are also returned as the standard `{ "error": ... }` envelope with `400`/`413`.

### `POST /api/v1/uploads`

`multipart/form-data` with field `file` containing a `.db` or `.db.gz` OpenStrap Edge export, up to 2 GB.

- Query `?force=true` (or `force=1`) re-ingests an identical snapshot instead of returning a duplicate.
- Returns `200` with an `UploadRun`. Files larger than 2 GB return `413`; malformed/non-SQLite data returns `400`.
- Uploaded bytes are staged, hashed by SHA-256, archived under `snapshots/`, and ingested read-only.

### `GET /api/v1/uploads`

Query: optional `limit` (default `100`).

Returns `{ "uploads": UploadRun[] }` ordered newest first. Empty history returns `{ "uploads": [] }`.

### `POST /api/v1/uploads/scan-inbox`

Triggers an immediate scan of `DATA_DIR/inbox` (in addition to the background `INBOX_POLL` watcher).

Returns `{ "scanned": 2, "ingested": UploadRun[] }`; `ingested` is `[]` when no settled files were processed.

---

## Overview, Trends & Day Detail

### `GET /api/v1/overview`

```json
{
  "hasData": true,
  "latestDay": {
    "date": "2026-12-09",
    "source": "band",
    "deviceFamily": "gen5",
    "algoVersion": 141,
    "imported": false,
    "finalized": false,
    "metrics": {
      "readiness": 74, "rmssd": 55, "rhr": 58, "strain": 10.2,
      "tst_min": 420, "efficiency": 91, "resp_rate": 15.1,
      "spo2": null, "calories_total": 2100
    }
  },
  "baselines28d": { "readiness": 68.2, "rmssd": 51.4, "rhr": 59.1, "strain": 11.3, "tst_min": 412, "efficiency": 89.5, "resp_rate": 15.4 },
  "deltas": { "readiness": 5.8, "rmssd": 3.6, "rhr": -1.1, "strain": -1.1, "tst_min": 8.0, "efficiency": 1.5, "resp_rate": -0.3 },
  "recentDays": [],
  "topInsights": [],
  "bandStatus": {
    "deviceFamily": "gen5",
    "lastSeenTsMs": 1796836003000,
    "latestBatteryPct": 78,
    "oneHzSpanHours": 38.5,
    "oneHzRows": 135910,
    "rrRows": 78123
  },
  "workoutSummary30d": { "count": 24, "totalMin": 1120, "totalStrain": 240.5, "totalCalories": 9800 },
  "latestUploadDiff": null,
  "longitudinalBrief": {
    "headline": "Recovery baseline is stable",
    "whatItMeans": "...",
    "whatToTry": "...",
    "autonomicState": "balanced",
    "autonomicPattern": "balanced",
    "autonomic": "balanced",
    "sri": 82.4,
    "socialJetlagMin": 28,
    "sjl": 28,
    "loadRatio": 1.07,
    "load": 1.07,
    "monotony": 1.82,
    "regimeStatus": "calibrated",
    "regimeCalibration": "calibrated",
    "calibrating": false,
    "summary90d": "..."
  }
}
```

- `latestDay` is `null` when no daily data exists; `recentDays` is the last up to 30 `DaySummary` objects sorted ascending by date (`[]` when empty).
- `topInsights` contains up to 4 deterministic `InsightCard` objects (`[]` when empty).
- `baselines28d` and `deltas` map the baseline metric keys (`readiness`, `rmssd`, `rhr`, `strain`, `tst_min`, `efficiency`, `resp_rate`) to numbers or `null`.
- `longitudinalBrief` carries the plain-English Overview summary fields (including autonomic pattern, sleep regularity, load ratio/monotony, and calibration status); nullable metrics are `null`.
- `latestUploadDiff` is the newest upload (including its `diff` changelog) or `null` when nothing has been uploaded.
- `latestBatteryPct` is nullable.

### `GET /api/v1/trends`

Query: `from=YYYY-MM-DD`, `to=YYYY-MM-DD` (both optional; default to full available range), `metrics=readiness,rmssd,...` (optional comma-separated subset; default canonical metric set), `bucket=day|week|month` (default `day`), `compare=prev|yoy` (default `prev`).

Returns `{ from, to, bucket, days: DaySummary[], seams: SeamMarker[], summary: Record<string, MetricSummary>, baseline28d, regimeSummaries, slopes, comparison }`.

- `SeamMarker`: `{ date, reason, fromSource, toSource, fromAlgo, toAlgo, fromDeviceFamily, toDeviceFamily }`. `reason` is one of `provenance_change`, `source_change`, `algo_change`, `source_and_algo_change`, or `device_family_change`.
- `MetricSummary`: `{ count, mean, min, max, p10, p50, p90, latest, baseline28d }`; all statistical fields except `count` are nullable when no non-null observations exist.
- `regimeSummaries` lists sensor/provenance periods (`RegimeSummary`), `slopes` lists Theil–Sen trend estimates, and `comparison` holds Prior-Period or Year-over-Year deltas (`mode`, `available`, windows, `deltas`, `pctDeltas`, `note`).
- `DaySummary` carries provenance (`date`, `source`, `deviceFamily`, `algoVersion`, `imported`, `finalized`) and `metrics` (nullable values, never imputed).
- With no data, returns empty collections and a comparison block with `note: "No data yet."`.

### `GET /api/v1/trends/scatter`

Query: `x` and `y` (required trend metrics), optional `lag` (integer `-14..14`, default `0`), `from`, `to`, `regime` (default `all`; matches source, device family, or `source/deviceFamily`).

Returns `{ x, y, lag, points: [{ date, yDate, x, y }], n, nEff, spearmanR, pearsonR, pValue, slope, intercept, plainMeaning, regimeWarning }`.

- `lag` pairs each day's X with Y on the calendar date offset by `lag` days (positive = Y later).
- Correlations are `null` when fewer than 2 paired non-null days exist; `regimeWarning` is populated when `regime=all` combines multiple provenance regimes.

### `GET /api/v1/cohorts`

Query: `granularity=week|month` (default `month`), `from`, `to` (optional; default full range).

Returns `{ granularity, cohorts: CohortRow[], regimes: RegimeSummary[], periodComparison, adherence }`. `adherence` reports coverage, sleep-adherence percentage, and training-day count; `regimes` include `calibrating` and `calibrationTarget` (nights, default 28).

### `GET /api/v1/days/{date}`

Path `date` must be `YYYY-MM-DD` (otherwise `400`). Returns `404` with `{ "error": ... }` when no day result exists for that date.

```json
{
  "date": "2026-12-09",
  "algoVersion": 141,
  "source": "band",
  "deviceFamily": "gen5",
  "imported": false,
  "finalized": false,
  "scalars": { "readiness": 74, "rmssd": 55, "rhr": 58, "spo2": null },
  "sleep": {
    "window": {},
    "accounting": {},
    "hypnogram": [{ "start": 1796680000000, "end": 1796683600000, "stage": "deep" }]
  },
  "series": { "hr": { "t": [1796680000000], "v": [58] } },
  "sessions": [],
  "hasOneHz": true
}
```

- `scalars` values and `series[*].v` entries are nullable; missing is `null`.
- `sleep.hypnogram`, `sessions`, and `series` entries are absent/empty arrays rather than fabricated data when not available.

---

## Raw 1 Hz, RR & Band Telemetry

All raw endpoints accept optional epoch-millisecond `from` and `to`. When omitted, the server falls back to the full available range (`minTsMs`..`maxTsMs`). If only one bound is provided, the other is derived from the available range.

### `GET /api/v1/raw/ranges`

Returns `{ hasRaw, minTsMs, maxTsMs, totalOneHzRows, totalRrRows, devices, availableDays }`.

- `devices`: `string[]` (`[]` when none).
- `availableDays`: `[{ utcDay, date, oneHzRows, rrRows, fromArchive }]` (`[]` when no raw telemetry; drives the Raw Explorer day picker).
- When `hasRaw` is `false`, numeric bounds are `0` and arrays are empty.

### `GET /api/v1/raw/series`

Query: `from`, `to`, `px` (max output points target, default `4000`), `device` (optional, including empty string for primary band), `fields` (optional comma-separated; default `hr,skin_temp_c,dyn_accel_g,signal_quality_logvar,band_sleep_state,step_count`).

Returns:

```json
{
  "mode": "raw",
  "from": 1796698037000,
  "to": 1796836003000,
  "bucketMs": 0,
  "totalRows": 135910,
  "ts": [1796698037000],
  "raw": { "hr": [62, 63] },
  "buckets": {},
  "stats": {
    "hr": { "min": 37, "max": 126, "mean": 71.1, "p50": 69, "p95": 98, "nonNullCount": 135858 }
  }
}
```

- `mode` is `"raw"` or `"bucketed"`. In `"raw"` mode, `raw[field]` is an array aligned with `ts` (values may be `null`). In `"bucketed"` mode, `bucketMs` is non-zero and `buckets[field]` has `{ min, max, mean, count }` arrays aligned with bucket-start `ts`.
- `stats[field]` holds whole-range `{ min, max, mean, p50, p95, nonNullCount }`; nullable stats are `null` when no non-null samples exist.
- Unknown field names return `400`.

### `GET /api/v1/raw/rr`

Query: `from`, `to`, `px` (default `4000`), `device` (optional).

Returns:

```json
{
  "mode": "beats",
  "bucketMs": 0,
  "ts": [1796698481000],
  "rrMs": [980],
  "buckets": {},
  "stats": {
    "count": 78123,
    "meanRrMs": 1012.3,
    "rmssdMs": 54.1,
    "sdnnMs": 78.2,
    "pnn50Pct": 28.4,
    "minRrMs": 333,
    "maxRrMs": 2400
  }
}
```

- `mode` is `"beats"` or `"bucketed"`. Bucketed mode provides `buckets: { p05, p50, p95, rmssd, count }` aligned with bucket `ts`.
- `stats` fields are nullable when insufficient beats exist.

### `GET /api/v1/raw/band`

Query: `from`, `to` (optional epoch ms).

Returns:

```json
{
  "battery": [{ "tsMs": 1796698037000, "pct": 78 }],
  "events": [{ "tsMs": 1796698037000, "name": "sync", "payload": "{}" }],
  "eventCounts": { "sync": 1 },
  "rawArchiveSummary": { "count": 0, "reasons": {} }
}
```

- **Fallback behavior:** if no raw 1 Hz/RR telemetry range is available (or the requested raw window cannot be resolved), `/raw/band` falls back to querying the full stored range for battery, band events, and raw archive frames instead of returning a zero-width window. Battery/event history therefore remains visible even on exports without decoded raw telemetry.
- `battery`, `events` are always arrays (`[]` when empty); `eventCounts` and `rawArchiveSummary.reasons` are objects (`{}` when empty). `rawArchiveSummary.count` is the total quarantined/archived frame count in range.

---

## Sessions / Workouts

### `GET /api/v1/sessions`

Query: `from=YYYY-MM-DD`, `to=YYYY-MM-DD` (optional), `type=<optional>`.

Returns `{ totalCount, sessions: SessionRow[], byType: sessionTypeStat[] }`.

- `sessions` is `[]` when none match.
- `SessionRow`: `{ id, date, startTsMs, endTsMs, type, status, durationMin, strain, calories, maxHr, avgHr, source }`. `endTsMs` and numeric metrics are nullable; timestamps are epoch milliseconds; `date` is the local physiological day derived using the stored timezone offset.
- `byType`: `[{ type, count, totalMin, avgDurationMin, avgStrain, avgMaxHr, avgCalories, nextDayReadinessDelta, nextDayHrvPctDelta }]`, sorted by count descending then type. Averages/deltas are nullable when no data supports them.
- `byType` is `[]` when there are no sessions.

### `GET /api/v1/sessions/{id}`

Returns the full detail for a single session as a `SessionRow`-shaped object (same core fields as `sessions[]`: `id`, `date`, `startTsMs`, `endTsMs`, `type`, `status`, `durationMin`, `strain`, `calories`, `maxHr`, `avgHr`, `source`, with missing metrics as `null`). Additive detail fields may be included; clients should ignore unknown fields.

- Unknown session IDs return `404 Not Found` with `{ "error": ... }`.

---

## Deterministic Insights (Zero AI)

### `GET /api/v1/insights/deterministic`

Query: `window=90` (`30`, `90`, `365`, or `all`; invalid values fall back to `90`).

Returns:

```json
{
  "generatedAt": "...",
  "windowDays": 90,
  "dataQualityNote": "...",
  "cards": [
    { "id": "...", "category": "load|recovery|sleep|anomaly|correlation|raw", "severity": "positive|info|warning|alert", "title": "...", "metric": "...", "detail": "...", "evidence": "...", "recent": false }
  ],
  "acwr": {
    "current": { "date": "...", "acute7d": 11.2, "chronic28d": 10.5, "ratio": 1.07, "zone": "optimal|undertraining|building|overreaching" },
    "series": [{ "date": "...", "strain": 10.2, "acute7d": 11.2, "chronic28d": 10.5, "ratio": 1.07 }]
  },
  "anomalies": [
    { "date": "...", "severity": "info|watch|alert", "score": 2.8, "source": "band|whoop_export", "signals": [{ "metric": "rhr", "value": 68, "baseline": 58.2, "zScore": 2.4 }], "summary": "...", "persistedDays": 2, "sustained": false, "recent": true, "daysAgo": 0 }
  ],
  "correlations": [
    { "xMetric": "strain", "yMetric": "rmssd", "lagDays": 1, "r": -0.34, "n": 85, "strength": "moderate", "direction": "negative", "interpretation": "..." }
  ],
  "weekdayPatterns": [
    { "weekday": 0, "label": "Sun", "count": 41, "avgReadiness": 71.2, "avgHrv": 54.0, "avgRhr": 58.1, "avgStrain": 10.4, "avgSleepMin": 438 }
  ],
  "workoutImpacts": [
    { "type": "running", "count": 26, "avgStrain": 13.8, "nextDayReadinessDelta": -4.2, "nextDayHrvPctDelta": -6.1, "nextDayRhrDelta": 1.3 }
  ],
  "sleepArchitecture": {
    "avgTstMin": 418,
    "avgRemPct": 22.1,
    "avgDeepPct": 19.4,
    "avgEfficiency": 89.2,
    "sleepDebt7dMin": 42,
    "consistencyScore": 78,
    "trend": [{ "date": "...", "tstMin": 420, "remMin": 92, "deepMin": 80, "lightMin": 248, "efficiency": 91 }]
  },
  "rawTelemetryInsights": {
    "available": true,
    "spanHours": 38.5,
    "nocturnalHrNadir": 44,
    "meanRmssdMs": 54.1,
    "skinTempMinC": 26.8,
    "skinTempMaxC": 40.0,
    "skinTempAvgC": 33.0,
    "goodSignalPct": 96.2,
    "missingHrPct": 0.04,
    "bandEventsCount": 1501
  }
}
```

- **Empty determinism:** with no or sparse data, `cards`, `acwr.series`, `anomalies`, `correlations`, `weekdayPatterns`, `workoutImpacts`, `sleepArchitecture.trend`, and every anomaly's `signals` are guaranteed to be JSON `[]`, never `null`.
- `acwr.current` is nullable when insufficient strain history exists. Numeric metrics inside cards/analytics are nullable and are never substituted with zero.
- Anomalies add `recent` and `daysAgo` relative to the latest day in the dataset. Events within 3 days keep active alert/watch copy (`recent: true`); older events are historical context (`severity: "info"`, `recent: false`) and are ranked below active and ongoing pattern cards.
- Responses also include longitudinal analytics blocks: `autonomic` (Plews/Buchheit lnRMSSD, SWC, CV7, calibration), `loadAnalysis` (uncoupled ACWR/EWMA, Foster monotony/strain, weekly load series, HR-zone/HRR/VO₂max availability), `allostaticLoad` (3-day-persistence robust MAD anomalies + allostatic proxy), and `longitudinal` (`regimes`, `monthlyCohorts`, `periodComparison` incl. optional `yearOverYear`, `slopes` with bootstrap CI/SWC, and `seasonality` calibration). `sleepArchitecture` includes Interval-SRI, social jetlag, bedtime/wake SD, sleep need/source, and net sleep balance.
- Deterministic insights make **zero network or AI calls**; every number is computed locally from non-null stored observations.

---

## Optional AI Insights & Offline Briefs (BYOK — Off by Default)

Deterministic insights, **Offline Briefs** (`mode: "offline"`), and Copyable Dossiers (`GET /api/v1/ai/dossier`) are fully functional with no provider configured and make zero outbound network calls. For BYOK analysis/test requests, when no provider/model/API key (or local Ollama endpoint) is configured, AI endpoints report unconfigured status and requests return `400` with the standard error envelope.

`AIConfig` (secret-free public config) has shape:

```json
{ "configured": false, "provider": "openai_compat", "baseUrl": "", "model": "", "hasApiKey": false }
```

The API never returns the stored API key, only `hasApiKey`.

### `GET /api/v1/ai/config`

Returns `AIConfig` reflecting effective settings: saved UI configuration overrides environment variables (`AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`), with provider defaults and fallbacks applied.

### `PUT /api/v1/ai/config`

Request body:

```json
{
  "provider": "openai",
  "baseUrl": "https://api.openai.com/v1",
  "model": "gpt-4o-mini",
  "apiKey": "sk-...",
  "clearApiKey": false
}
```

- `provider` is required and must be one of `openai`, `anthropic`, `openrouter`, `ollama`, `openai_compat`.
- `model` is required. `baseUrl` is optional except for `openai_compat`, where it is required; provider defaults apply otherwise.
- `apiKey`: omitted or empty keeps any previously stored key; a non-empty value replaces it.
- `clearApiKey`: when `true`, removes the stored API key while saving the other settings (useful to delete a saved key without clearing provider/model).
- Returns `200` with the updated `AIConfig`. Invalid provider/model/config returns `400`.

### `DELETE /api/v1/ai/config`

Clears the saved AI configuration (provider, base URL, model, and stored API key) from `meta.sqlite` and returns the resulting `AIConfig`. Environment-provided `AI_*` variables, if present, still act as fallback. Calling it when nothing is stored succeeds.

### `POST /api/v1/ai/test`

Performs a minimal connectivity round trip against the provider.

- Request body is optional. When omitted/empty, tests the saved/environment configuration.
- Optional **draft override**: send any subset of `{ provider, baseUrl, model, apiKey, clearApiKey }` (same fields/semantics as `PUT /ai/config`) to test unsaved settings without persisting them. If `apiKey` is omitted/empty, the existing effective key may be used; `clearApiKey: true` tests without the saved key.
- Returns `200` with `{ "ok": true, "latencyMs": 312, "model": "gpt-4o-mini", "error": "" }`. Provider/connectivity failures return `200` with `"ok": false` and a populated `error` string; invalid request configuration or unconfigured state returns `400`.

### `POST /api/v1/ai/analyze`

Request body:

```json
{
  "preset": "executive",
  "windowDays": 90,
  "question": "Optional custom question when preset is custom",
  "mode": "byok",
  "allowOffline": false
}
```

- `preset`: `executive`, `training_load`, `sleep_recovery`, `anomaly_audit`, `custom`, `quarterly_review`, `sleep_circadian`, `seasonality_drift`, or `experiment_review`. `custom` requires a non-empty `question`.
- `windowDays` defaults to `90` when `<= 0` and is clamped to `7..3650`.
- `mode`: `offline` or `byok` (invalid values return `400`). Offline reports are generated locally with zero network calls, saved like other reports, and carry `provider: "offline"` and `model: "deterministic-v2"`.
- `allowOffline`: when `mode` is omitted and `allowOffline` is `true`, an unconfigured server falls back to offline mode; if a provider is configured it uses `byok`.
- Returns `200` with a persisted `AIReport`. Provider errors, unconfigured BYOK state, unknown presets, and missing custom questions return `400` with `{ "error": ... }`.

### `AIReport` shape

```json
{
  "id": "air_1797690000000000000",
  "preset": "executive",
  "provider": "openai",
  "model": "gpt-4o-mini",
  "windowDays": 90,
  "generatedAt": "2026-12-19T18:30:00Z",
  "title": "Executive wellness briefing",
  "summary": "First paragraph summary, up to 600 characters.",
  "markdown": "Full markdown report...",
  "tokens": 1842,
  "latencyMs": 4210,
  "error": ""
}
```

- `generatedAt` is RFC 3339; `title` is the preset title; `markdown` is the model's response; `summary` is the first paragraph (truncated to 600 chars with `…` if needed).
- `tokens` is total provider tokens when reported (`0` if absent for a provider); `latencyMs` is round-trip generation time in milliseconds.
- `error` is empty/omitted on successful reports and populated on failed/partial persisted reports. Missing dossier values remain JSON `null`.

**Dossier disclosure:** the only data sent to a provider is the preset system/user prompt, an optional custom question, and a compact deterministic dossier containing: `generatedAt`, `windowDays`, `dataQuality`, `acwr` (latest 28 days of the series in prompt bundles), `anomalies`, `correlations`, `workoutImpacts`, `sleepArchitecture`, `rawTelemetry` summary stats, `provenanceSeams`, full-window `weeklyCohorts` and `monthlyCohorts`, `allSeams`, `regimes` (sensor periods/calibration), `autonomic`, `sleepRegularity`, `loadAnalysis`, `allostaticLoad`, `slopes`, `periodComparison`, `sessionSummaryByMonth`, user-authored `annotations`, and up to 14 recent compact daily rows (`date`, `source`, `deviceFamily`, `algoVersion`, `imported`, `readiness`, `rmssd`, `rhr`, `strain`, `tstMin`, `efficiency`, `respRate`). Raw 1 Hz/RR samples, device identifiers, filenames, SQL results, raw database files, and session-level history are never included. Offline briefs and the `/ai/dossier` prompt bundle never leave the server.

### `GET /api/v1/ai/dossier`

Zero-BYOK copy/paste package for web ChatGPT, Claude, Gemini, etc. Query: optional `preset` (default `executive`, must be valid), `window` (`30`, `90`, `365`, `all`, or positive day count clamped `7..3650`; default `90`), optional `question`.

Returns `{ dossier, promptMarkdown, summaryStats }`, where `promptMarkdown` is a ready-to-paste Markdown prompt embedding the JSON dossier. Makes no outbound calls.

### `GET /api/v1/ai/reports`

Returns `{ "reports": AIReport[] }` ordered newest first. Empty list is `[]`.

### `DELETE /api/v1/ai/reports/{id}`

Deletes a saved report. Returns `{ "ok": true }`; unknown ID returns `404` with `{ "error": ... }`.

---

## Annotations & N-of-1 Experiments

- `GET /api/v1/annotations` — Query: optional `from`, `to`, `category`. Returns `{ annotations: Annotation[], count }` (empty list `[]` when none).
- `POST /api/v1/annotations` — Body `{ date (required, YYYY-MM-DD), endDate?, category? (default "note"), title (required), notes?, tags? }`. Returns the created `Annotation`.
- `PUT /api/v1/annotations/{id}` — Updates provided fields; unknown ID returns `404`.
- `DELETE /api/v1/annotations/{id}` — Returns `{ "ok": true }`; unknown ID returns `404`.
- `GET /api/v1/annotations/{id}/impact` — Runs autocorrelation-aware before/after comparison for the annotation (respecting provenance regimes). Returns `AnnotationImpact` with before/after windows & N, `metrics` (`readiness`, `rmssd`, `ln_rmssd`, `rhr`, `tst_min`, `strain`, `efficiency`, `midsleep_sec`) including means, delta, Hedges' `g`, delta/SWC, and Newey–West 95% CI (`ciLow`/`ciHigh`), plus `regimeCrossed`, `verdict`, and plain-English `summary`. Unknown ID returns `404`.

---

## Read-Only SQL Workbench & Export

### SQL Workbench sandbox restrictions

The Workbench is enforced by `backend/internal/sqlguard` and an in-memory, read-only DuckDB engine:

- **Read-only surface:** queries run against an in-memory DuckDB with only materialized views/tables from local storage (`onehz`, `rr`, `one_min` views; `daily_metrics`, `day_results`, `sessions`, `band_battery`, `band_events`, `metric_series`, `domain_rows` tables). `domain_rows` mirrors optional imported snapshot tables (journal, food, medications, labs, ECG, etc.) into DuckDB. There is no writable user database and no attachment to arbitrary files.
- **Single statement only:** comments are stripped and tokenised; multiple statements are rejected. A single optional trailing semicolon is allowed.
- **Allowed leading keywords:** `SELECT`, `WITH`, `EXPLAIN`, `DESCRIBE`, `SHOW` for interactive queries. Exports additionally require the query to lead with `SELECT` or `WITH` (single statement) because it is wrapped in `COPY (...) TO ...`.
- **Blocked keywords (even nested):** `ATTACH`, `DETACH`, `COPY`, `INSTALL`, `LOAD`, `PRAGMA`, `SET`, `RESET`, `INSERT`, `UPDATE`, `DELETE`, `DROP`, `CREATE`, `ALTER`, `TRUNCATE`, `REPLACE`, `MERGE`, `EXPORT`, `IMPORT`, `CHECKPOINT`, `VACUUM`, `GRANT`, `REVOKE`, `CALL`, `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`, `PUT`, `GET`. Keywords inside string literals or quoted identifiers are ignored by the tokenizer; comments are stripped so they cannot hide keywords.
- **Lexer rejections:** dollar quoting (`$...$`), unterminated strings, unterminated quoted identifiers, unterminated block comments, and empty queries are rejected with `400`.
- **Resource caps:** interactive results are capped at 5,000 rows (`truncated: true` when more rows exist); DuckDB defaults to a 1.5 GB memory limit and 4 threads, configurable via `DUCKDB_MEMORY_LIMIT` and `DUCKDB_THREADS`. Intermediate state spills automatically to `DATA_DIR/tmp/duckdb` when memory is exceeded. Exports are written to `DATA_DIR/tmp` and removed after serving.
- The sandbox protects data integrity for trusted local users; combine with `AUTH_TOKEN` before network exposure.

### `GET /api/v1/sql/schema`

Returns `{ tables: TableInfo[], presets: Preset[] }` where `TableInfo` is `{ name, kind: "view"|"table", rowCount, columns: [{ name, type }] }` and `Preset` is `{ id, title, description, sql }`. Lists exposed views/tables and 10 built-in starter queries.

### Saved SQL queries

- `GET /api/v1/sql/saved` — Returns `{ queries: SavedQuery[], saved: SavedQuery[] }` ordered newest first (`[]` when empty).
- `POST /api/v1/sql/saved` — Body `{ title?, description?, sql (required) }`; returns the saved query (`id`, `title`, `description`, `sql`, `createdAt`, `updatedAt`).
- `DELETE /api/v1/sql/saved/{id}` — Returns `{ "ok": true }`; unknown ID returns `404`.

### `GET /api/v1/domain`

Query: optional `table` filter and `limit` (default `100`, clamped `1..1000`). Returns `{ counts: Record<string, number>, rows: [{ tableName, rowKey, snapshotId, payload }] }` for optional domain rows mirrored from imported snapshots (journal, food, medications, labs, ECG, etc.). Empty collections are `{}` / `[]`.

### `POST /api/v1/sql/query`

Request body: `{ "sql": "SELECT ..." }`.

Returns `{ columns: string[], rows: any[][], rowCount: number, truncated: boolean, durationMs: number }`.

- `rows` are positional arrays matching `columns`; SQL `NULL` values serialize as JSON `null`; rows are capped at 5,000.
- `durationMs` is server query execution time.
- Missing `sql`, invalid JSON, rejected SQL, or DuckDB errors return `400` with `{ "error": ... }`.

### `POST /api/v1/sql/export?format=csv|parquet`

Request body: `{ "sql": "SELECT ..." }`.

- `format` defaults to `csv`; any value other than `csv` or `parquet` returns `400`.
- SQL must pass the same sandbox guard and lead with a single `SELECT` or `WITH` statement.
- CSV responses use `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="openstrap-export-<UTC timestamp>.csv"`.
- Parquet responses use zstd compression, `Content-Type: application/octet-stream`, and `Content-Disposition: attachment; filename="openstrap-export-<UTC timestamp>.parquet"`.
- Validation errors before streaming return the standard JSON `{ "error": ... }` envelope with status `400`.
