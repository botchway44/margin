# The background watcher

Scheduled runs only fire while Margin's store is running. The background watcher is a macOS login item that
starts the store when you log in and starts it again whenever it stops, so a run is not missed because the store
died. It is **off until you turn it on** (Systems page, "Background watcher").

## The picture: how the store comes back

[![The background watcher and its restart loop](images/watcher-01-restart-loop.png)](images/watcher-01-restart-loop.svg)

The left column is the first start. The right column is what happens every time the store stops: launchd starts it again, and each start writes one line and tidies runs.

Where in the code: `store/src/chatstore/launchagent.py` (`KeepAlive`, `ThrottleInterval`), `instance.py` (lock and events), `schedule.py` (`recover`).

## What it does

- Starts the store at login, using the same command the app uses (`ONLY=store ./run.sh`).
- Starts it again within about 10 seconds whenever it stops, for any reason (macOS launchd does this; Margin runs no
  second watcher of its own).
- Keeps one store only. The store takes a lock on `~/.margin/store.lock`, so the app, `./run.sh` and the watcher can
  never run two at once. A second start says "another Margin store is already running" and exits.
- Writes every start to `~/.margin/watcher/events.jsonl` (when, process, build, why). The reasons are: `first`,
  `clean-restart` (it was stopped the normal way), `restarted-after-crash` (it was killed or crashed), `login`
  (the Mac started again). The Systems page shows the last 20 as "Recent restarts".
- A run that was in progress when the store died is marked **interrupted** (with a plain reason and an update),
  and the job carries on at its next time. Runs that came due while the store was off are then caught up as before
  (run once if under an hour late, otherwise recorded as missed). Interrupted runs are marked first, then missed
  runs are caught up.
- After a crash restart you get an update: "The store restarted itself".

## Turn it on and off

Systems page, "Background watcher": **Turn on** (it asks first) or **Turn off**. Turning it off removes the login item.
If the watcher itself started the store, the store stops with it; press Start on "Chat store" to bring it back. The card says so after Turn off, and only in that case (`store/tests/jobs/test_watcher.py` checks both).
The pill has a dot before its words: a ring means Off, a solid dark dot means On, a pulsing dot means starting, a red dot means down. Colour is never the only sign.

## Where things are

| What | Where |
|---|---|
| The login item | `~/Library/LaunchAgents/app.margin.store.plist` |
| What launchd printed | `~/.margin/logs/watcher-launchd.log` |
| The store's own log | `~/.margin/logs/store.log` |
| Start history | `~/.margin/watcher/events.jsonl` |

## Remove it by hand

If the app will not open, in Terminal:

```
launchctl bootout gui/$(id -u)/app.margin.store
rm ~/Library/LaunchAgents/app.margin.store.plist
```

Check nothing is left: `launchctl list | grep margin.store` prints nothing.

## Known limit: Documents, Desktop and Downloads

macOS does not let a background login item read the Documents, Desktop or Downloads folders (it fails with
"Operation not permitted"). If Margin lives in one of them, **Turn on** says so and installs nothing: move Margin
to the Applications folder (or another folder outside those three) and turn it on again.

## For developers

- Code: `store/src/chatstore/launchagent.py` (plist, `launchctl bootstrap|bootout`), `instance.py` (lock and events),
  `schedule.py` (`recover`), routes `GET /api/watcher`, `POST /api/watcher/install|remove` (these two need the page token).
- Tests never touch the real label or your LaunchAgents: `MARGIN_WATCHER_LABEL`, `MARGIN_WATCHER_DIR` and
  `MARGIN_WATCHER_LAUNCHCTL` (a fake program) are for tests only.
- Real launchd test (skipped by default): `MARGIN_REAL_LAUNCHD=1 uv run pytest -q -s tests/jobs/test_watcher_real.py`
  from `store/`. It installs a temporary label with a throwaway folder and port, kills the store with `kill -9`,
  waits for the new one, then removes everything.
- Real-Electron check of the card: `desktop/test/watcher-card.mjs` (fake launchctl; build the UI with
  `VITE_STORE_URL=http://127.0.0.1:8221` first).
