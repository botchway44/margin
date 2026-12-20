# The background watcher

Scheduled runs fire only while Margin's store runs. The watcher is a macOS login item that starts the store at login and restarts it whenever it stops. It is **off until you turn it on** (Systems page, "Background watcher").

[![The background watcher and its restart loop](images/watcher-01-restart-loop.png)](images/watcher-01-restart-loop.svg)

Code: `store/src/chatstore/launchagent.py` (`KeepAlive`, `ThrottleInterval`), `instance.py` (lock, events), `schedule.py` (`recover`).

## What it does

- Starts the store at login with the app's own command (`ONLY=store ./run.sh`) and restarts it within about 10 seconds whenever it stops (macOS launchd; Margin runs no second watcher).
- One store only: a lock on `~/.margin/store.lock`. A second start says "another Margin store is already running" and exits.
- Logs every start to `~/.margin/watcher/events.jsonl`, with reason `first`, `clean-restart`, `restarted-after-crash` or `login`. The Systems page shows the last 20.
- A run in progress when the store died is marked **interrupted** and the job carries on at its next time. Then runs that came due while the store was off are caught up (run once if under an hour late, otherwise recorded as missed).
- After a crash restart you get an update: "The store restarted itself".

## Turn it on and off

Systems page, "Background watcher": **Turn on** (asks first) or **Turn off** (removes the login item). If the watcher started the store, Turn off stops it too; press Start on "Chat store" to bring it back (the card says so, only in that case). The status pill never relies on colour alone (ring Off, solid dot On, pulsing starting, red down).

## Where things are

| What | Where |
|---|---|
| Login item | `~/Library/LaunchAgents/app.margin.store.plist` |
| launchd output | `~/.margin/logs/watcher-launchd.log` |
| Store log | `~/.margin/logs/store.log` |
| Start history | `~/.margin/watcher/events.jsonl` |

## Remove it by hand

If the app will not open:

```
launchctl bootout gui/$(id -u)/app.margin.store
rm ~/Library/LaunchAgents/app.margin.store.plist
```

Check: `launchctl list | grep margin.store` prints nothing.

## Known limit: Documents, Desktop and Downloads

macOS stops a background login item reading those folders ("Operation not permitted"). If Margin lives in one, **Turn on** says so and installs nothing: move Margin to Applications (or any other folder) first.

## For developers

- Routes: `GET /api/watcher`, `POST /api/watcher/install|remove` (page token).
- Tests use `MARGIN_WATCHER_LABEL`, `MARGIN_WATCHER_DIR`, `MARGIN_WATCHER_LAUNCHCTL` (a fake program) and never touch real LaunchAgents.
- Real launchd test (skipped by default): `MARGIN_REAL_LAUNCHD=1 uv run pytest -q -s tests/jobs/test_watcher_real.py` from `store/` (temporary label, `kill -9`, cleans up).
- Real-Electron card check: `desktop/test/watcher-card.mjs` (build the UI with `VITE_STORE_URL=http://127.0.0.1:8221` first).
