# Contributing to OpenStrap Local

Thanks for helping improve OpenStrap Local! This project is a local-first, self-hosted biometric analytics workbench. Contributions should keep it private, honest about missing data, and easy to run on a home server.

## Local Development Setup

### Prerequisites

- **Node.js 22** and npm (for the React + TypeScript + uPlot frontend in `web/`)
- **Go 1.24** with a C compiler (DuckDB uses CGO) for the backend in `backend/`
- **Docker** (optional) — used by `make docker-up`, Docker fallback targets, and the Docker CI job

If Go is not installed locally, the Makefile automatically runs Go targets inside a cached `golang:1.24-bookworm` Docker container.

### Quick start

```bash
# Install web dependencies
cd web && npm ci && cd ..

# Terminal 1: frontend dev server (Vite)
make dev-web

# Terminal 2: backend API server (native Go)
cd backend
DATA_DIR=../data STATIC_DIR=../web/dist ADDR=:8080 CGO_ENABLED=1 go run ./cmd/server
```

Open the Vite URL printed by `make dev-web` during frontend work, or build the SPA and use the Go server directly:

```bash
make build-web
make build-go
DATA_DIR=./data STATIC_DIR=./web/dist ADDR=:8080 ./backend/bin/openstrap-local
```

### Docker-only workflow

```bash
cp .env.example .env
make docker-up        # build and start in the background
make docker-logs      # follow logs
make docker-down      # stop services
```

Run `make help` to list all targets.

## Running Tests

```bash
make test             # Go tests + web tests
make test-go          # Go only (native Go or Docker fallback)
make test-web         # frontend only
make typecheck-web    # TypeScript type-check
make vet-go           # go vet
```

CI runs `gofmt` checks, `go vet ./...`, `CGO_ENABLED=1 go test -race ./...`, and a backend build, plus `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` for the frontend, and a Docker image build.

## Coding Standards

### Missing-data honesty rule

This is the core product invariant and the most important review criterion:

- **Missing measurements are always JSON `null` (or `nil` pointers in Go), never `0`.** Do not impute, forward-fill, substitute zero, or coerce missing values into `0` in ingest, analytics, API responses, or UI fallbacks.
- Preserve `null` through nullable pointers/optional fields and render missing values as `—`/“No data” in the UI.
- `device_id` `""` (empty string) is the primary band and must never be coerced to `null`.
- UI code must defensively handle absent fields and nullable values without treating absence as a real measurement.
- Insight text and AI prompts must say a metric is missing when it is absent; never invent, estimate, or extrapolate values.

### Schema resilience

OpenStrap Edge database exports evolve over time. Ingestion must remain resilient:

- Introspect tables and columns; treat expected tables/columns as optional when absent and default missing values to null.
- Never assume fixed column order, exact schema versions, or that every export contains raw `decoded_onehz` / `substrate_archive` tables.
- Unknown or additive tables/columns should be ignored safely rather than failing the whole import.
- Preserve provenance (`source`, `device_family`, `algo_version`, `imported`, `finalized`) on every daily/session record so provenance seams remain visible.
- Preserve malformed archive frames by counting/quarantining them instead of silently fabricating samples.
- Prefer `CREATE TABLE IF NOT EXISTS` and additive migrations in local metadata storage.

### General guidelines

- Keep changes focused and within existing package patterns (`backend/internal/...`, `web/src/...`).
- Update `docs/API_CONTRACT.md` whenever API shapes, status codes, or error behavior change.
- Never commit `data/`, `*.db*`, `*.osbk`, `*.parquet`, `.env`, API keys, or personal health exports.
- Keep the app local/offline: no telemetry, no outbound calls outside the user-configured AI provider, and no external CDN/runtime assets in the SPA.
- Preserve read-only SQL Workbench guardrails (`backend/internal/sqlguard`); add tests for any new blocked syntax or bypass attempt.
- Format Go code with `gofmt`. Keep TypeScript type-checking clean.

## Pull Request Checklist

- [ ] `make test` passes (or explain why a target is unavailable in your environment).
- [ ] `make typecheck-web` and `make vet-go` pass.
- [ ] `gofmt` reports no unformatted Go files in `backend/`.
- [ ] Missing values remain `null`; no fabricated or imputed measurements.
- [ ] Schema changes are additive and resilient to older/newer Edge exports.
- [ ] `docs/API_CONTRACT.md` and `README.md` updated for user-visible or API changes.
- [ ] New behavior includes tests where practical (including SQL guard or ingest edge cases).
- [ ] No personal data, `.env` values, API keys, or build artifacts are included.
- [ ] Docker changes were verified with a local build (`make docker-build`) if applicable.
- [ ] Commits and PR description clearly explain the change and its user impact.
