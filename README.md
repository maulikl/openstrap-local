# OpenStrap Local

**Self-hosted, local-first biometric analytics workbench for [OpenStrap Edge](https://github.com/OpenStrap/edge) SQLite exports (`.db` / `.db.gz`).**

OpenStrap Local ingests your Edge database snapshots into compact Parquet telemetry and a local metadata store, then serves a fast dark-mode explorer from your own home server. It runs 100% locally: no cloud account, no telemetry, no external runtime assets, and no AI calls unless you explicitly configure a BYOK provider.

![OpenStrap Local — Command Center Overview](docs/screenshots/overview.png)
*Command Center overview showing readiness gauge, 28-day baselines & deltas, sleep/workout/band cards, and 30-day trajectory with provenance seam (synthetic demo data).*

---

## Screenshots

> All screenshots below use 100% synthetic demo data — click any image to view full resolution.

| Multi-Year Trends & Provenance Seams | Day Detail Drawer & Sleep Hypnogram |
| :---: | :---: |
| ![Multi-Year Trends with Provenance Seams](docs/screenshots/trends.png) | ![Day Detail Drawer with Sleep Architecture and Intraday HR](docs/screenshots/day-detail.png) |
| *Daily trajectories, 7d/28d moving averages, distribution stats, and explicit `whoop_export` → `Native Gen5` seam markers.* | *Slide-over inspector with daily scalars, stage swimlane hypnogram, and intraday heart-rate curves.* |

| 1 Hz & Beat-to-Beat RR Telemetry Lab | Sleep Architecture & Workout Impact |
| :---: | :---: |
| ![Raw 1 Hz and RR Telemetry Explorer](docs/screenshots/raw-telemetry.png) | ![Sleep Architecture and Workout Recovery Impact](docs/screenshots/sleep-workouts.png) |
| *Day picker, drag-to-zoom 1 Hz HR & sensor streams, beat-to-beat RR/RMSSD envelopes, battery history, and firmware events.* | *Synchronized window KPIs, stacked nightly REM/Deep/Light bars, efficiency trend, and per-workout next-day recovery impact.* |

| Deterministic Insights Studio (Zero AI) | Sandboxed Read-Only SQL Workbench |
| :---: | :---: |
| ![Deterministic Insights Studio](docs/screenshots/insights.png) | ![Sandboxed Read-Only DuckDB SQL Workbench](docs/screenshots/sql-workbench.png) |
| *100% local statistical insights: anomaly radar, ACWR training load, sleep debt/consistency, correlations, and optional BYOK AI Analyst.* | *Schema browser over Parquet & metadata views, curated presets, query history, and one-click CSV / Parquet export.* |

---

## Overview & Key Features

- **Overview** — Latest day snapshot, 28-day baselines and deltas, provenance/source badges, band status (device family, battery, raw telemetry span), recent 30-day trend context, top deterministic insight cards, and 30-day workout summary.
- **Multi-Year Trends with Provenance Seams** — Query arbitrary date ranges and metrics across years of history. Trend responses include distributions (`p10`/`p50`/`p90`, mean, min/max, latest, 28-day baseline) and explicit **seam markers** wherever data switches between `whoop_export` and native `band` capture or changes algorithm version, so mixed-provenance history is never blended silently.
- **1 Hz / RR Raw Telemetry Explorer with Day Picker** — Browse every UTC day that has raw telemetry, zoom into raw 1 Hz heart rate, skin temperature, dynamic acceleration, signal quality, sleep state, step counts, and more, or inspect beat-to-beat RR intervals with RMSSD/SDNN stats. Large windows automatically downsample to bucketed min/max/mean/count views. Includes battery history, band events, and pure-Go decoders for `substrate_archive` (`OSA1`) and `series_codec` data.
- **Sleep & Workout Impact + Session Detail** — Sleep architecture summaries, hypnogram timelines, efficiency, sleep debt, and consistency alongside workout sessions with per-type next-day readiness, HRV %, and resting-HR impact. Open individual session details from workout and day views.
- **Deterministic Insights + Optional BYOK AI Analyst** — Evidence-backed, deterministic analytics (ACWR training load, anomaly radar, lagged correlations, weekday rhythm, workout recovery impact, sleep architecture, 1 Hz telemetry audit) run entirely offline. Optionally connect your own OpenAI, Anthropic, OpenRouter, Ollama, or OpenAI-compatible endpoint for narrative deep-dives written only from an aggregated statistical dossier.
- **Sandboxed Read-Only SQL Workbench with CSV/Parquet Export** — Explore DuckDB views/tables over daily metrics, sessions, battery/events, and raw Parquet telemetry with curated presets and schema browsing. Queries are guarded as read-only single statements; results cap at 5,000 rows, and exports stream CSV or zstd Parquet.
- **Drag-and-Drop & Inbox Auto-Ingest** — Drop an Edge export onto the UI (up to 2 GB) or place `.db` / `.db.gz` files in `./data/inbox/` (for example from an iOS Files/SMB share). The watcher ingests settled files automatically, archives processed files, and deduplicates content by SHA-256. Missing measurements are always represented as `null`, never fabricated as `0`.

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│  Browser SPA — React 19 + TypeScript + Vite + Tailwind + uPlot     │
│  /api/v1 JSON · optional Bearer / X-API-Key · same-origin UI       │
└───────────────────────────────┬────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────┐
│  Go 1.24 HTTP server (net/http) — serves API + built SPA assets    │
│                                                                    │
│  ├── SQLite metadata (modernc.org/sqlite, pure Go)                 │
│  │     daily results, sessions, baselines, uploads, AI config      │
│  │     and saved AI reports → data/meta.sqlite                     │
│  │                                                                 │
│  ├── DuckDB (in-memory, CGO, memory/thread capped)                 │
│  │     views over zstd Parquet + mirrored meta tables              │
│  │     read-only SQL Workbench + raw telemetry queries             │
│  │                                                                 │
│  └── Ingester & inbox watcher                                      │
│        read-only SQLite snapshot → pure-Go OSA1/series_codec       │
│        → zstd Parquet partitions + meta.sqlite                     │
└────────────────────────────────────────────────────────────────────┘
```

- **Backend:** Go 1.24, embedded **DuckDB** for analytical queries over **zstd Parquet**, **SQLite** metadata (pure-Go `modernc.org/sqlite`), and pure-Go decoders for OpenStrap `OSA1` (`substrate_archive`) frames and `series_codec` curves.
- **Frontend:** TypeScript, React, Vite, Tailwind CSS, TanStack Query, and **uPlot** for responsive high-resolution charts. Production assets are compiled into the Docker image and served by the Go server.
- **Storage layout:** Content-addressed gzipped raw snapshots, partitioned Parquet for `onehz`, `rr`, and `one_min` rollups, and a single SQLite metadata database. See [Data Persistence](#data-persistence-backup--reset).
- **API contract:** See [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) for every endpoint, error envelope, auth behavior, and SQL sandbox guarantee.

---

## Quick Start (Docker Compose)

**Prerequisites:** Docker Engine/Desktop with Compose v2.

```bash
# 1. Optional: create a local environment file
cp .env.example .env

# 2. Build and start
docker compose up -d --build

# 3. Check health
curl http://localhost:8080/api/v1/health
```

Open **http://localhost:8080**.

To import data, either:

- Drag and drop an OpenStrap Edge export (`Settings › Your data › Export the database` in Edge) onto the UI — `.db` or `.db.gz`, up to 2 GB; or
- Copy `.db` / `.db.gz` files into `./data/inbox/` (for example over an SMB share from iOS Files). The server checks the inbox on the `INBOX_POLL` interval and archives processed files under `./data/inbox/processed/`.

Useful Compose commands:

```bash
docker compose logs -f --tail=200   # follow logs
docker compose down                 # stop services (data stays in ./data)
docker compose up -d --build        # rebuild and restart after upgrades
```

The image can also be built directly with a version stamped into the binary:

```bash
docker build --build-arg VERSION=0.2.0 -t openstrap-local:latest .
```

### Configuration

Copy `.env.example` to `.env` and adjust as needed. `.env` is gitignored; never commit secrets.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | Host port published by Docker Compose (`http://localhost:PORT`). |
| `ADDR` | `:8080` | Server listen address inside the container or for native runs. With Compose, leave at `:8080`; Compose maps `PORT` to container port `8080`. The container healthcheck derives its port from `ADDR`. |
| `INBOX_POLL` | `15s` | How often to scan `./data/inbox/` for new exports. Accepts Go duration strings (e.g. `30s`, `2m`). |
| `AUTH_TOKEN` | *(blank)* | Optional shared secret. When set, `/api/v1/*` (except `/api/v1/health`) requires `Authorization: Bearer <token>` or `X-API-Key: <token>`. Leave blank for local-only use; set a long random value before Tailscale/LAN exposure. |
| `CORS_ORIGINS` | *(blank)* | Optional comma-separated allowlist of browser origins permitted to call the API (e.g. `https://openstrap.tailnet.ts.net`). Leave blank for local same-origin use. |
| `AI_PROVIDER` | *(blank)* | Optional BYOK provider: `openai`, `anthropic`, `openrouter`, `ollama`, or `openai_compat`. Blank disables AI and keeps deterministic-only mode. |
| `AI_BASE_URL` | *(blank)* | Optional provider base URL override. Required for `openai_compat`; sensible defaults are built in for the other providers. |
| `AI_MODEL` | *(blank)* | Model name for your configured provider. |
| `AI_API_KEY` | *(blank)* | API key for your provider (not required for a local `ollama` server). |
| `VERSION` | `0.2.0` | Optional Compose build arg stamped into the binary via `-ldflags`. |

> AI settings can also be configured in the UI (**Insights › AI Analyst**). Saved UI settings are stored in `./data/meta.sqlite` and override environment values; environment variables remain a fallback. Clear saved settings with the UI, `DELETE /api/v1/ai/config`, or `PUT /api/v1/ai/config` with `"clearApiKey": true`.

---

## Data Persistence, Backup & Reset

All server state lives in `./data`, bind-mounted to `/data` in the container and excluded from git/Docker build contexts:

```text
data/
├── snapshots/          # Content-addressed raw exports: <sha256>.db.gz
├── parquet/
│   ├── onehz/          # Partitioned zstd Parquet 1 Hz telemetry
│   ├── rr/             # Partitioned zstd Parquet beat-to-beat RR intervals
│   └── rollups/
│       └── one_min/    # 1-minute telemetry rollups
├── meta.sqlite         # Derived daily results, sessions, baselines, uploads,
│                       # saved AI reports, and AI config (including API key)
├── meta.sqlite-wal     # SQLite write-ahead log while running
├── meta.sqlite-shm     # SQLite shared-memory file while running
├── inbox/              # Watched drop folder for auto-ingest
│   └── processed/      # Archived files after successful inbox ingestion
└── tmp/                # Temporary staging and exports
```

> **Linux file ownership:** the container runs as UID/GID `10001` (`openstrap`). If you run on Linux with a host bind mount, ensure `./data` is writable by that ID, e.g. `sudo chown -R 10001:10001 ./data` (Docker Desktop on macOS/Windows handles this automatically).

### Backup

Stop the container first so SQLite flushes cleanly, then copy the entire data directory:

```bash
docker compose down
tar -czf "openstrap-backup-$(date +%F).tar.gz" data/
docker compose up -d
```

The raw snapshots in `./data/snapshots/` are sufficient to rebuild derived data, but backing up the whole directory preserves upload history, saved AI reports, and configuration. Store backups securely and separately from `.env` (which may contain `AUTH_TOKEN` or `AI_API_KEY`). Restore by stopping the container, replacing `./data` with the backed-up directory, fixing ownership on Linux if needed, and starting again.

### Reset

> **Warning:** deleting `./data` permanently removes all imported health data, upload history, saved AI reports, and stored AI configuration.

```bash
docker compose down
rm -rf ./data
# Linux only: recreate a writable directory for UID/GID 10001
# mkdir -p data && sudo chown -R 10001:10001 data
docker compose up -d --build
```

---

## Security & Privacy

OpenStrap Local is built for a trusted home server, not public multi-tenant hosting. See [`SECURITY.md`](SECURITY.md) for the full security policy and reporting process.

- **100% local, offline assets.** The Docker image bundles the compiled SPA, and the server serves all assets itself. No CDN, remote font, analytics, or third-party runtime script is loaded.
- **Zero telemetry.** The application does not send usage analytics, crash reports, or health data to the OpenStrap project. Outbound requests occur only when you configure and explicitly use the optional AI Analyst with a remote provider (or fetch data from a URL you configured).
- **Non-root container & least privilege.** The runtime image uses a dedicated `openstrap` user/group (UID/GID `10001`), and Compose sets `no-new-privileges:true` with capped, rotated JSON logs.
- **Optional API authentication.** Set `AUTH_TOKEN` in `.env` and send either `Authorization: Bearer <token>` or `X-API-Key: <token>` on API requests. `GET /api/v1/health` stays public for container healthchecks and reports `authRequired`. Without `AUTH_TOKEN`, anyone who can reach the port can use the instance.
- **Optional CORS allowlist.** Set `CORS_ORIGINS` to a comma-separated list of trusted origins if a separate browser origin needs API access. Leave blank for local same-origin use.
- **Sandboxed SQL Workbench.** The workbench runs read-only against an in-memory DuckDB instance containing only local views/tables. The SQL guard tokenizes input, strips comments, rejects multiple statements and side-effecting keywords (`ATTACH`, `COPY`, `INSTALL`, `LOAD`, `PRAGMA`, DDL/DML, transaction commands, etc.), allows only single `SELECT`/`WITH`/`EXPLAIN`/`DESCRIBE`/`SHOW` queries, and restricts exports to `SELECT`/`WITH`. Results are capped at 5,000 rows. See the API contract for the full list.

### Optional BYOK AI Analyst — Data Disclosure

AI is **off by default**; deterministic insights never make network calls. When you configure a provider and run an analysis, only a compact, aggregated deterministic dossier is sent to your provider:

`generatedAt`, `windowDays`, `dataQuality`, `acwr`, `anomalies`, `correlations`, `workoutImpacts`, `sleepArchitecture`, `rawTelemetry` summary statistics, `provenanceSeams`, and up to 30 recent compact daily rows (`date`, `source`, `imported`, `readiness`, `rmssd`, `rhr`, `strain`, `tstMin`, `efficiency`, `respRate`), plus the preset instructions and any custom question you typed. Missing metrics are `null`. **Not sent:** raw 1 Hz/RR samples, SQL results, database files, device identifiers, uploaded filenames, or session-level history.

Your provider's privacy and retention terms apply. For a completely local AI setup, use `AI_PROVIDER=ollama` or `openai_compat` pointed at a server you control. API keys are stored in plaintext in `./data/meta.sqlite` (or in `.env`); protect that directory, never commit `.env`, and clear/rotate keys if exposed. The API only returns `hasApiKey`, never the key itself.

### Exposing Privately with Tailscale Serve

Use [Tailscale Serve](https://tailscale.com/kb/1312/serve) for HTTPS access from your own devices without opening router ports:

```bash
# Strongly recommended before enabling Serve:
#   set a long random AUTH_TOKEN in .env and restart the container
tailscale serve --bg 8080
tailscale serve status
```

**Warnings:**

- Set `AUTH_TOKEN` before using Tailscale Serve, especially on shared tailnets or any tailnet you do not fully administer. A shared tailnet member or broad ACL could otherwise reach your dashboard, SQL workbench, uploads, and AI configuration.
- Restrict reachability with tailnet ACLs to specific users/devices/tags rather than `*` or broad shared groups.
- **Do not enable Tailscale Funnel or expose the port to the public internet without an authentication layer.** OpenStrap Local is not designed as an internet-facing service.
- Remove the Serve configuration with `tailscale serve reset`.
- Docker Compose publishes the port on host interfaces. On untrusted networks, firewall it or bind to loopback (`127.0.0.1:${PORT:-8080}:8080`).

---

## Local Development & Testing

**Prerequisites:** Node.js 22 with npm; Go 1.24 with a C compiler (CGO for DuckDB) — or Docker, which the Makefile uses as an automatic Go fallback.

```bash
# Frontend dependencies
cd web && npm ci && cd ..

# Run the Vite dev server
make dev-web

# In another terminal, run the Go API server natively against local dirs
cd backend
DATA_DIR=../data STATIC_DIR=../web/dist ADDR=:8080 CGO_ENABLED=1 go run ./cmd/server
```

Common `make` targets (run `make help` for the full list):

| Target | Description |
| --- | --- |
| `make test` | Run both Go and web test suites. |
| `make test-go` / `make vet-go` / `make build-go` | Go tests, `go vet`, and binary build. If native Go is missing, runs in `golang:1.24-bookworm` with cached module and build volumes. |
| `make test-web` / `make typecheck-web` / `make build-web` | Frontend tests, TypeScript check, and production build. |
| `make build` | Build the web SPA and Go server. |
| `make docker-build` / `make docker-up` / `make docker-down` / `make docker-logs` | Docker image and Compose lifecycle helpers. |
| `make clean` | Remove build/coverage artifacts without touching `./data`. |

CI (`.github/workflows/ci.yml`) runs on pushes to `main` and pull requests: Go 1.24 (`gofmt` check, `go vet`, `CGO_ENABLED=1 go test -race ./...`, backend build), Node 22 (`npm ci`, `npm run typecheck`, `npm test`, `npm run build`), and a Buildx-cached `docker build`.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for setup details, coding standards (especially the missing-data honesty rule and schema resilience), and the PR checklist.

---

## License & Credits

Released under the [MIT License](LICENSE). Copyright (c) 2026 OpenStrap Local Contributors.

Built on and grateful to the open-source ecosystem: [OpenStrap Edge](https://github.com/OpenStrap/edge), [DuckDB](https://duckdb.org/) and `duckdb-go`, [`modernc.org/sqlite`](https://modernc.org/sqlite), [React](https://react.dev/), [uPlot](https://github.com/leeoniya/uPlot), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/), [TanStack Query](https://tanstack.com/query), [marked](https://marked.js.org/), [DOMPurify](https://github.com/cure53/DOMPurify), and [Lucide](https://lucide.dev/).
