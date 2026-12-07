# desktop

The Electron app. It is a window around the chat app, with the visible browser, computer control, scheduled-job approval and the services menu.

Back to the [root README](../README.md) or the [docs index](../docs/README.md).

- Run it from source with `./desktop.sh` at the repo root. See [Desktop app](../docs/DESKTOP.md).
- Tests: `cd desktop && npm test` (more in [Development](../docs/DEVELOPMENT.md)).
- Folders: `browser/` (visible browser), `computer/` (Swift helper and policy), `google/`, `schedule/`, `services/` (control panel).
- Build a release: [RELEASE.md](../docs/RELEASE.md).
