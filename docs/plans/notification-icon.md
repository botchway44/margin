# C-314: notifications show the Electron atom, not the Margin icon

## Paths that post a notification
- App running (`desktop/notify.js`): the Margin main process; macOS uses the running bundle's id and icon.
- App not running: the store (`notify_send.py`) starts `Margin --notify-only` (`notify-helper.js`); attributed to the bundle that executable sits in. Scheduled jobs and "Updates" use this path.
- No Margin app found: `osascript` (Script Editor icon, no click target); last resort only.

## Cause
The bundles are right (id `app.margin.desktop`, icns present in the released 0.2.0 and the dev wrapper `desktop/build/Margin.app`). The cause is identity: the dev wrapper and released app share ONE bundle id, and macOS keeps the notification icon per id, learned from the first copy it saw. Earlier dev wrappers and plain `electron .` carried Electron's atom, so the cached atom wins. Two apps with one id also let Launch Services pick either for `margin://` and the banner.

## Fix (smallest correct)
1. `make-app.sh` gives the dev wrapper its own id, `app.margin.desktop.dev` (overridable); the stamp includes the id so old wrappers are re-made; paths are overridable so the script is testable on a fake Electron.
2. `scripts/bundle-identity.mjs` reads an Info.plist (read-only) and reports a wrong id, missing `CFBundleIconFile`, or an icns not in `Resources`; `release-smoke.mjs` runs it on the sealed app (writes nothing).
3. Store tests pin the sender choice (helper when the app binary exists, `osascript` only when none).

## What the owner must do
Open the new dev build once and allow notifications for "Margin" (the dev id is new). A cached atom on the released app clears with `killall NotificationCenter` (then `killall usernoted`); Margin edits nothing in the notification database.

## Proof
Unit tests on make-app.sh plist output and the identity checker; one test notification from the dev build under a temp HOME.
