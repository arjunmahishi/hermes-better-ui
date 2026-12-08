# hermes-better-ui

A small, fast chat UI for a [Hermes](https://github.com/NousResearch/hermes-agent) agent.

It runs on the same machine as Hermes, as the same user, and gets one-use tickets from the
gateway's local control socket, as Hermes Desktop does. It has no login, so put your own access
control in front of it.

## Why

"Better" means better for me. The Hermes Webapp is too bloated for how I use it: settings,
cron, MCP, skills, files, git, and more. I just want to talk to my agent.

- **Chat only.** Sessions, grouped into categories, and nothing else.
- **No extra login.** I self-host Hermes on my home server, and Cloudflare Zero Trust already
  guards it. A second Hermes login was just another hoop, so this UI has none.
- **Keyboard first.** ⌘K reaches every chat and command, including switching models.
- **Quiet transcripts.** Tool calls and reasoning fold into one trace per reply: open while it
  runs, closed when it's done.
- **Small.** One Go binary next to Hermes, and it works in any browser, including a phone,
  with no Hermes Desktop to install.

## Also

- Clarifying questions are answered inline, like approvals; Stop interrupts a reply.
- The palette also sets a chat's reasoning effort and the default model for new chats.
- Each chat has its own URL. Rename, archive, delete and move from the header menu or the
  palette.
- Images and files: attach, paste or drop them; they show in the transcript.
- Reconnects on its own, catching up on what it missed mid-reply.

## Screenshots

<table>
  <tr>
    <td colspan="2"><a href="docs/img/01-overview.png"><img src="docs/img/01-overview.png" alt="hermes-better-ui with a chat open"></a></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/img/02-trace.png"><img src="docs/img/02-trace.png" alt="A reply's trace"></a><br><sub>The trace: reasoning and tool calls</sub></td>
    <td width="50%" valign="top"><a href="docs/img/03-approval.png"><img src="docs/img/03-approval.png" alt="Inline approval"></a><br><sub>Approvals answered inline while a reply runs</sub></td>
  </tr>
  <tr>
    <td valign="top"><a href="docs/img/04-command-palette.png"><img src="docs/img/04-command-palette.png" alt="Command palette"></a><br><sub>⌘K palette</sub></td>
    <td valign="top"><a href="docs/img/05-switch-model.png"><img src="docs/img/05-switch-model.png" alt="Switching model"></a><br><sub>Switching a chat's model</sub></td>
  </tr>
</table>

## Architecture

### App architecture

![App architecture](docs/img/architecture.png)

### My home deployment

![My home deployment](docs/img/deployment.png)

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
