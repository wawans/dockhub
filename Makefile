SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

HOST_UID := $(shell id -u)
HOST_GID := $(shell id -g)
DOCKER_CMD := $(shell docker info >/dev/null 2>&1 && echo "env HOST_UID=$(HOST_UID) HOST_GID=$(HOST_GID) docker" || echo "sudo env HOST_UID=$(HOST_UID) HOST_GID=$(HOST_GID) docker")
COMPOSE := $(DOCKER_CMD) compose -f docker-compose.dev.yml
API_EXEC := $(COMPOSE) exec -T api

.PHONY: help dev-up dev-down dev-logs install proto openapi migrate \
        lint-web lint-api lint-agent lint \
        test-web test-api test-agent test \
        build-web build-agent build check

help: ## Show available Dockhub workspace targets
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

dev-up: ## Start local dev stack (FrankenPHP API, PostgreSQL 17, Valkey/Redis, Mailpit, MinIO, Traefik v3)
	$(COMPOSE) up -d --build --wait

dev-down: ## Stop local dev stack
	$(COMPOSE) down

dev-logs: ## Tail local dev stack logs
	$(COMPOSE) logs -f

install: ## Install dependencies across apps/web, apps/api (via Docker), and services/agent
	cd apps/web && npm ci
	$(API_EXEC) composer install --no-interaction --prefer-dist
	cd services/agent && go mod download

migrate: ## Run Laravel migrations against PostgreSQL 17 inside the API container
	$(API_EXEC) php artisan migrate

proto: ## Generate Go gRPC/Protobuf stubs from contracts/proto/agent/v1/agent.proto
	buf lint contracts/proto
	buf generate contracts/proto --template contracts/proto/buf.gen.yaml

openapi: ## Export OpenAPI 3.1 contract from apps/api into contracts/openapi.yaml
	$(API_EXEC) php artisan scramble:export --path=/contracts/openapi.yaml

lint-web: ## Lint and typecheck apps/web (Biome + tsc)
	cd apps/web && npm run lint && npm run typecheck

lint-api: ## Format check and static analysis for apps/api (Pint + Larastan inside Docker)
	$(API_EXEC) ./vendor/bin/pint --test
	$(API_EXEC) ./vendor/bin/phpstan analyse --memory-limit=512M

lint-agent: ## Lint services/agent (go vet + golangci-lint if installed)
	cd services/agent && go vet ./... && (command -v golangci-lint >/dev/null 2>&1 && golangci-lint run ./... || true)

lint: lint-web lint-api lint-agent ## Run all linters across the monorepo

test-web: ## Run Vitest unit & contract guard tests in apps/web
	cd apps/web && npm run test

test-api: ## Run Pest test suite against real PostgreSQL 17 inside the API container
	$(COMPOSE) exec -T \
		-e APP_ENV=testing \
		-e DB_CONNECTION=pgsql \
		-e DB_HOST=postgres \
		-e DB_PORT=5432 \
		-e DB_DATABASE=dockhub_test \
		-e DB_USERNAME=dockhub \
		-e DB_PASSWORD=dockhub_dev_password \
		api ./vendor/bin/pest

test-agent: ## Run Go unit tests with race detector in services/agent
	cd services/agent && go test -race ./...

test-e2e: ## Run live end-to-end runtime verification against dockhub-dev stack
	bash scripts/e2e-runtime-test.sh

verify-prod: ## Run full MVP v1.0 production readiness automated gate across all monorepo scopes
	bash scripts/verify-prod-readiness.sh

test: test-web test-api test-agent ## Run all tests across the monorepo

build-web: ## Build production SPA bundle in apps/web
	cd apps/web && npm run build

build-agent: ## Cross-compile dockhub-agent, dockhub-hub, and dockhub for linux/amd64 and linux/arm64
	@mkdir -p services/agent/dist
	cd services/agent && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o dist/dockhub-agent-linux-amd64 ./cmd/dockhub-agent
	cd services/agent && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o dist/dockhub-agent-linux-arm64 ./cmd/dockhub-agent
	cd services/agent && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o dist/dockhub-hub-linux-amd64 ./cmd/dockhub-hub
	cd services/agent && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o dist/dockhub-hub-linux-arm64 ./cmd/dockhub-hub
	cd services/agent && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o dist/dockhub-linux-amd64 ./cmd/dockhub
	cd services/agent && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o dist/dockhub-linux-arm64 ./cmd/dockhub

build: build-web build-agent ## Build all frontend and Go artifacts

check: lint test build ## Run full monorepo verification (lint + typecheck + tests + builds)
