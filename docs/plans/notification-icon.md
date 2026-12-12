# C-314: notifications show the Electron atom, not the Margin icon

## Every path that posts a notification

| Path | Process that sends it | macOS attributes it to |
|---|---|---|
| App running: schedule updates, browser, computer control (`desktop/notify.js` `createNotifier`) | the Margin main process (Electron `Notification`) | the running bundle's id and icon |
| App not running: the store (`store/src/chatstore/notify_send.py`) starts `Margin --notify-only` (`desktop/notify-helper.js`) | the same Margin executable, accessory mode | the bundle that executable sits in |
| Store, no Margin app found at all | `osascript` | Script Editor (wrong icon, no click target); last-resort fallback only |
| "Updates" / scheduled jobs | go through `fallback_for(..., send_notification)`: the store path above | same |

No other helper app (MarginComputer / LlamaComputer) posts notifications.

## What the bundles hold (read-only inspection)

- Released 0.2.0 in Applications: `CFBundleIdentifier app.margin.desktop`, `CFBundleIconFile icon.icns`, the icns is present.
- Dev wrapper `desktop/build/Margin.app` (made by `scripts/make-app.sh`): the same id `app.margin.desktop`, `CFBundleIconFile Margin`, `Margin.icns` present.

So the files are right. The cause is the identity, not the icon file: the dev wrapper and the released app share ONE bundle id, and macOS keeps the
notification icon per bundle id, learned from the first copy it saw. Earlier dev wrappers (and a plain `electron .`) carried Electron's atom
(make-app.sh's own comment says it "used to keep Electron's icon after the swap"), so the cached atom wins for every later Margin with that id.
Two apps with one id also let Launch Services pick either path for `margin://` and for the banner.

## Fix (smallest correct)

1. `make-app.sh` gives the dev wrapper its own id, `app.margin.desktop.dev` (overridable), so it gets a fresh icon/permission record and never
   collides with the released app. The stamp includes the id so existing wrappers are re-made. Paths for source and output become overridable so the
   script is testable without the real Electron download.
2. `scripts/bundle-identity.mjs` reads an app's Info.plist (read-only) and reports a wrong id, a missing `CFBundleIconFile`, or an icns not in
   `Resources`. `release-smoke.mjs` runs it on the sealed app (it writes nothing, so the seal stays valid).
3. Store: tests pin which sender is chosen (helper with the app binary when one exists, osascript only when none).

## What the owner must do

Open the new dev build once and allow notifications for "Margin" (the dev id is new). The released app's cached atom, if any, is cleared by:
`killall NotificationCenter` (and, if it persists, `killall usernoted`); no file under the notification database is edited by Margin.

## Proof

Unit tests on the plist results of make-app.sh run on a fake Electron.app and on the identity checker; one test notification from the dev build
under a temp HOME, read visually.
