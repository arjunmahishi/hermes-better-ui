.PHONY: build web test dev mock linux

# The Go binary embeds web/dist, so the UI is built first.
build: web
	go build -o bin/hermes-better-ui .

web:
	cd web && pnpm install --frozen-lockfile && pnpm build

test: web
	go vet ./...
	go test -count=1 ./...

# Linux build for running next to Hermes on a server.
linux: web
	GOOS=linux GOARCH=amd64 go build -o bin/hermes-better-ui-linux-amd64 .

# Local dev against mockhermes: Go server on :8765, Vite (HMR) on :5173.
dev:
	@mkdir -p .mockhermes
	@trap 'kill 0' EXIT; \
	go run ./cmd/mockhermes -home .mockhermes & \
	sleep 1; HERMES_HOME=$$PWD/.mockhermes go run . & \
	cd web && pnpm dev
