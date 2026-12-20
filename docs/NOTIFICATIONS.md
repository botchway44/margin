# Notifications

Every notification belongs to Margin, and a click opens the thing it is about.

[![How a notification is shown when Margin is open or closed](images/notifications-01-open-or-closed.png)](images/notifications-01-open-or-closed.svg)

The dark question splits open from closed; both end at the same link, which opens the run, task or job. Code: `desktop/notify.js`, `desktop/notify-helper.js`, `desktop/deeplink.js`, `store/src/chatstore/updates.py` (`ACTIVE_SECONDS`), `notify_send.py`, `notify_guard.py`.

## While Margin is open

All the app's notifications and Dock bounces go through `desktop/notify.js`. A click, or a banner's Show button, brings the window forward (also if minimised or hidden) and opens the item.

## The item: margin:// links

An update's notification carries `margin://open?update=<id>&job=<id>&run=<key>&task=<id>` (only plain ids get through). The app turns it into the route `#/open/<update>/<job>/<run>/<task>`, which opens the run as a chat, the task's page or the job's page, and replaces itself in the history so Back works. Handled while running (`open-url`, `second-instance`), at cold start, and as a link macOS sends before the window exists. The app registers `margin://` itself (`setAsDefaultProtocolClient`); `make-app.sh` and the release build put the link type in Info.plist.

## While Margin is closed

When no app has polled for 90 seconds, the store runs the app in notify-only mode: `Margin --notify-only --title ... --body ... --link margin://...` (`notify_send.py`, `notify-helper.js`). No window, no Dock icon, no lock; it waits up to 30 minutes for a click, which runs `open margin://...` and launches Margin on the item. macOS asks once to allow notifications from Margin. If no Margin app is found, the store falls back to `osascript`; that banner says Script Editor and cannot open anything.

## Tests never reach your screen

`notify_guard.py`: a store only really notifies when none of `MARGIN_NO_NOTIFY`, `MARGIN_TEST_OFFSCREEN`, `PYTEST_CURRENT_TEST` is set and its data folder is not under the system temp folder; otherwise the notification goes to `notifications-suppressed.log` in the data folder. In Electron tests `desktop/test-mode.js` replaces `Notification` with a recorder and never hands a `margin://` link to the OS.
