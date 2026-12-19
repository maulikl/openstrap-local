SHELL := /bin/sh

VERSION ?= 0.2.0
GO_IMAGE ?= golang:1.24-bookworm
GO_MOD_CACHE_VOLUME ?= openstrap-go-mod
GO_BUILD_CACHE_VOLUME ?= openstrap-go-build

.DEFAULT_GOAL := help
.PHONY: help dev-web build-web test-web typecheck-web test-go vet-go build-go test build \
	docker-build docker-up docker-down docker-logs clean

help:
	@echo "OpenStrap Local - common tasks"
	@echo ""
	@echo "  make dev-web         Start the Vite dev server for the web UI"
	@echo "  make build-web       Type-check and build the production SPA"
	@echo "  make test-web        Run frontend tests"
	@echo "  make typecheck-web   Run TypeScript type-checking"
	@echo "  make test-go         Run Go tests (native Go or Docker fallback)"
	@echo "  make vet-go          Run go vet (native Go or Docker fallback)"
	@echo "  make build-go        Build backend binary into backend/bin/"
	@echo "  make test            Run Go and web test suites"
	@echo "  make build           Build web SPA and Go server"
	@echo "  make docker-build    Build the Docker image (VERSION=$(VERSION))"
	@echo "  make docker-up       Build and start via Docker Compose"
	@echo "  make docker-down     Stop Docker Compose services"
	@echo "  make docker-logs     Follow Docker Compose logs"
	@echo "  make clean           Remove build and coverage artifacts (keeps data/)"
	@echo ""
	@echo "Variables: VERSION=$(VERSION) GO_IMAGE=$(GO_IMAGE)"

# Run a Go command natively when Go is installed, otherwise inside the official
# Go image with named volumes so module and build caches persist across runs.
define run_go
	@if command -v go >/dev/null 2>&1; then \
		echo "+ cd backend && $(1)"; \
		cd backend && $(1); \
	else \
		echo "+ go not found locally; running in $(GO_IMAGE) container"; \
		docker run --rm \
			-v "$(CURDIR)/backend:/src" \
			-v "$(GO_MOD_CACHE_VOLUME):/go/pkg/mod" \
			-v "$(GO_BUILD_CACHE_VOLUME):/root/.cache/go-build" \
			-w /src \
			-e CGO_ENABLED=1 \
			$(GO_IMAGE) sh -c '$(1)'; \
	fi
endef

dev-web:
	cd web && npm run dev

build-web:
	cd web && npm run build

test-web:
	cd web && npm test

typecheck-web:
	cd web && npm run typecheck

test-go:
	$(call run_go,CGO_ENABLED=1 go test ./...)

vet-go:
	$(call run_go,CGO_ENABLED=1 go vet ./...)

build-go:
	$(call run_go,mkdir -p bin && CGO_ENABLED=1 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o bin/openstrap-local ./cmd/server)

test: test-go test-web

build: build-web build-go

docker-build:
	docker build --build-arg VERSION=$(VERSION) -t openstrap-local:latest .

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f --tail=200

clean:
	rm -rf web/dist web/coverage backend/bin backend/server backend/coverage.out coverage.out
