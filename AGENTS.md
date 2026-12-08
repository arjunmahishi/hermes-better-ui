# Working on hermes-better-ui

- Use `make dev` locally. Stop the dev servers you start when you're done.
- Write integration and end-to-end tests only. Extend the existing tests and run `make test` after code changes.
- For UI changes, open the app in a real browser (for example, headed Playwright) and inspect screenshots. Don't rely on functional tests alone.
- Use `jj`. Commit each logical group separately. Use `<subsystem>: <summary>` (e.g. `sidebar: paginate categories` or `proxy: preserve WebSocket close codes`) and wrap the body.

## README screenshots

The gallery in `README.md` uses `docs/img/01-…05-*.png`. Retake one when the UI it shows changes visibly:

- Never shoot a real Hermes instance. Use mockhermes (`make dev`) so no personal chats show up.
- Replace the mock's placeholder text ("You said: …", `echo mock`, `mock/model`) with realistic demo data in a temporary edit to `internal/mockhermes`, and revert it afterwards. The e2e tests depend on the placeholders. To get categories, write `ui-categories.json` (`{"categories":[{"id","name"}],"sessions":{"<session id>":"<category id>"}}`) into the mock's home.
- 1440×900 at 2× scale, dark theme. 01 is a full window with a chat whose trace is expanded. 02 crops a copy of 01 to the trace. 03 crops a running reply to its approval card. 04 and 05 crop the palette. Leave a little margin (`sips -c <h> <w> --cropOffset <y> <x>`).
- Keep the file names, so the README needs no edit. Don't commit `.DS_Store` or the mock's home directory.
