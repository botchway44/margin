# Notifications

Every notification belongs to Margin, and a click opens the thing it is about.

## The picture: open or closed

[![How a notification is shown when Margin is open or closed](images/notifications-01-open-or-closed.png)](images/notifications-01-open-or-closed.svg)

The dark question splits the paths. Both end at the same link, which opens the run, the task or the job.

Where in the code: `desktop/notify.js`, `desktop/notify-helper.js`, `desktop/entry.js`, `desktop/deeplink.js`, `store/src/chatstore/updates.py` (`ACTIVE_SECONDS`), `notify_send.py`, `notify_guard.py`.

## While Margin is open

All of the app's notifications and Dock bounces go through `desktop/notify.js` (schedule updates, the agent browser, computer control). A click, or the Show button of a banner, brings the window forward (also if it was minimised or hidden) and opens the item.

## The item: margin:// links

A notification for an update carries `margin://open?update=<id>&job=<id>&run=<key>&task=<id>` (`desktop/deeplink.js`, and `item_link` in `store/src/chatstore/updates.py`). Only plain ids get through. The app turns it into the page route `#/open/<update>/<job>/<run>/<task>`, which opens the run as a chat, the task's page, or the job's page, and replaces itself in the history so Back works.

The app handles a link three ways: while it runs (`open-url`, `second-instance`), at a cold start (the first page load starts on the item), and as a link macOS sends before the window exists. The app registers `margin://` itself (`setAsDefaultProtocolClient`) and `make-app.sh` / the release build put the link type in the app's Info.plist.

## While Margin is closed

The store notices that no app polled for 90 seconds and runs the app in notify-only mode: `Margin --notify-only --title ... --body ... --link margin://...` (`store/src/chatstore/notify_send.py`, `desktop/notify-helper.js`). It shows no window and no Dock icon, takes no lock, and waits up to 30 minutes for a click. The click runs `open margin://...`, which launches Margin on the item. macOS asks once to allow notifications from Margin (System Settings > Notifications > Margin).

If no Margin app can be found at all, the store falls back to `osascript`. That banner says Script Editor and cannot open anything.

## Tests never reach your screen

`store/src/chatstore/notify_guard.py`: a store only really notifies when none of `MARGIN_NO_NOTIFY`, `MARGIN_TEST_OFFSCREEN`, `PYTEST_CURRENT_TEST` is set and its data folder is not under the system temp folder. Otherwise the notification is written to `notifications-suppressed.log` in the data folder. In Electron tests, `desktop/test-mode.js` replaces `Notification` with a recorder and never hands a `margin://` link to the OS.
