# hermes-better-ui

A small, fast chat UI for a [Hermes](https://github.com/NousResearch/hermes-agent) agent.

It runs on the same machine as Hermes, as the same user, and needs no login: it gets one-use
tickets from the gateway's local control socket, as Hermes Desktop does. Put your own access
control (e.g. Cloudflare Zero Trust) in front of it.

## What it does

- Chats with your Hermes agent: replies stream in, with tool calls and reasoning folded into one
  collapsed trace per reply.
- Sessions in a sidebar, grouped by Hermes project (Inbox for the rest); each has its own URL.
  Rename, archive, delete and move from the header menu or the palette.
- Projects: a chat started in one runs in the project's folder on the Hermes machine.
- Approvals and clarifying questions are answered inline; Stop interrupts a reply.
- ⌘K (Ctrl+K) palette: go to any chat, switch the chat's model or reasoning effort, set the default
  model for new chats, and the session commands.
- Images and files: attach, paste or drop them; they show in the transcript.
- Reconnects on its own, catching up on what it missed mid-reply. Works on a phone.

## Architecture

### App architecture

![App architecture](docs/architecture.png)

### My home deployment

![My home deployment](docs/deployment.png)

## Run

```sh
make build                 # needs Go and pnpm
HERMES_HOME=~/.hermes HERMES_UI_ADDR=127.0.0.1:8765 ./bin/hermes-better-ui
```

`make linux` builds `bin/hermes-better-ui-linux-amd64` for a server. To serve under a
subpath, set `HERMES_UI_BASE=/hermes-chat/` when starting the binary and configure the
reverse proxy to forward that path without stripping it. The base path defaults to `/` and
must have a leading and trailing slash.

## Develop

```sh
make dev    # mock Hermes + hermes-better-ui on :8765 + Vite on :5173
make test   # builds the UI, then runs the e2e tests (needs Chrome)
```

Tests are end-to-end only: the real server and the built UI against `internal/mockhermes`,
a fake gateway that speaks Hermes' wire protocol.
