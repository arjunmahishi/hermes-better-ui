# Working on hermes-better-ui

- Use `make dev` locally. Stop the dev servers you start when you're done.
- Write integration and end-to-end tests only. Extend the existing tests and run `make test` after code changes.
- For UI changes, open the app in a real browser (for example, headed Playwright) and inspect screenshots. Don't rely on functional tests alone.
- Use `jj`. Commit each logical group separately. Use `<subsystem>: <summary>` (e.g. `sidebar: paginate categories` or `proxy: preserve WebSocket close codes`) and wrap the body.
