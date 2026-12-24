.PHONY: help start build dev check test lint e2e

help: ## Show this list
	@grep -E '^[a-z0-9]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-8s %s\n", $$1, $$2}'

start: ## Run Callout with a public link (builds on first run)
	./scripts/start.sh

build: ## Rebuild the web app, the helper and the server
	./scripts/build.sh

dev: ## Hot-reloading web app plus a local server, no tunnel
	./scripts/dev.sh

check: lint test ## Lint, type-check and unit tests

test: ## Go and web unit tests
	cd server && go test -race ./...
	cd ptt-helper && go test ./...
	cd web && pnpm test

lint: ## go vet, oxlint and TypeScript
	cd server && go vet ./...
	cd ptt-helper && go vet ./... && GOOS=windows go vet ./...
	cd web && pnpm install --frozen-lockfile && pnpm lint && pnpm exec tsc -b --noEmit

e2e: ## Browser tests; only some suites: make e2e SUITES="chat fun"
	./scripts/e2e.sh $(SUITES)
