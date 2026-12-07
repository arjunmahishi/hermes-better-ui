# hermes-better-ui

A small, fast chat UI for a [Hermes](https://github.com/NousResearch/hermes-agent) agent.

It runs on the same machine as Hermes, as the same user, and needs no login: it gets one-use
tickets from the gateway's local control socket, as Hermes Desktop does. Put your own access
control (e.g. Cloudflare Zero Trust) in front of it.

## Run

```sh
make build                 # needs Go and pnpm
HERMES_HOME=~/.hermes HERMES_UI_ADDR=127.0.0.1:8765 ./bin/hermes-better-ui
```

`make linux` builds `bin/hermes-better-ui-linux-amd64` for a server.

## Develop

```sh
make dev    # mock Hermes + hermes-better-ui on :8765 + Vite on :5173
make test   # builds the UI, then runs the e2e tests (needs Chrome)
```

Tests are end-to-end only: the real server and the built UI against `internal/mockhermes`,
a fake gateway that speaks Hermes' wire protocol.
