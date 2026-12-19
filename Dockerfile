# syntax=docker/dockerfile:1

# Stage 1: Build TypeScript + React + uPlot SPA
FROM node:22-bookworm-slim AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY web/ ./
RUN npm run build

# Stage 2: Build Go server with embedded DuckDB (CGO) + pure-Go SQLite & OSA1 codec
# Note: running `go build` directly (instead of `go mod download`) avoids fetching
# DuckDB native libraries for unrelated OS/architectures (darwin/windows).
FROM golang:1.24-bookworm AS go-builder
ARG VERSION=0.2.0
WORKDIR /src/backend
COPY backend/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    sh -c 'for i in 1 2 3; do \
      GODEBUG=http2client=0 CGO_ENABLED=1 go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/openstrap-local ./cmd/server && exit 0; \
      echo "go build attempt $i failed, retrying..."; sleep 2; \
    done; exit 1'

# Stage 3: Minimal Debian runtime (glibc required for DuckDB)
FROM debian:bookworm-slim
LABEL org.opencontainers.image.title="OpenStrap Local" \
      org.opencontainers.image.description="Self-hosted, local-first biometric analytics workbench for OpenStrap Edge exports" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/maulikl/openstrap-local"

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      tzdata \
      curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 openstrap \
    && useradd --uid 10001 --gid openstrap --home-dir /app --no-create-home --shell /usr/sbin/nologin openstrap

WORKDIR /app
COPY --from=go-builder /out/openstrap-local /app/openstrap-local
COPY --from=web-builder /src/web/dist /app/web/dist

RUN mkdir -p /data/inbox /data/snapshots /data/parquet /data/tmp \
    && chown -R openstrap:openstrap /app /data

ENV ADDR=:8080 \
    DATA_DIR=/data \
    STATIC_DIR=/app/web/dist \
    INBOX_POLL=15s

EXPOSE 8080
VOLUME ["/data"]
USER openstrap

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c 'PORT=${ADDR##*:}; curl -fsS http://127.0.0.1:${PORT:-8080}/api/v1/health || exit 1'

ENTRYPOINT ["/app/openstrap-local"]
