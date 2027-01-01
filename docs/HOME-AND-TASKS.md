# Home, tasks, activity and the control panel

The Home page, the task list the assistant keeps, files made for you, and the services control panel.

Back to the [README](../README.md) or the [docs index](README.md).

## New chat screen

A greeting, one quiet line when something is waiting, the message box, and **Recent activity**: up to three cards, newest first, things that need you first (tasks to review, jobs waiting for approval, unread updates, work in progress, files I made). A card opens the right place on Home.

## Home

Open it at `#/home`, or with Home in the sidebar.

- A greeting and live counts ("You have 7 to-dos and 4 topics to catch up on."). A chip says when **Catch me up** last really ran; a click runs it now.
- **For you**: what needs an answer or approval, as cards with one button each. Three show at first; "Show N more" shows the rest.
- **Catch up**: the topics **Catch me up** wrote. A card opens the update, task or run it came from and counts as seen. Before Catch me up has ever run, this shows unread updates grouped by task, and nothing says "Updated".
- **Needs you**: urgent updates from scheduled tasks. They stay until you open, finish (the check) or postpone (the clock) them. Newest three, then "+N more"; no row when nothing is urgent; the greeting counts them first. Code: `HomeNeedsYou.svelte`, `NeedsYouCard.svelte`.
- Below, closed at first: On my list, Scheduled tasks, Made for you, Recent chats (most with "See all"); a **Pinned chats** group sits above Recent chats, open, only while some chat is pinned.
- Once, after an upgrade, Home can show a note that "This is my own Mac" is on, with a button to Settings > Tools; closing it or opening Settings from it hides it for good ([SECURITY](SECURITY.md#this-is-my-own-mac)). Other one-time notices (a model Margin picked, a model switch, "no model set up") use the same place.
- One **Systems** row shows whether the model and store run and opens the Systems page.

## Catch me up

Home's to-dos and topics come from a built-in scheduled task, **Catch me up**, on the Scheduled page like any task (runs in Runs).

- Runs every 2 hours, and when the Mac wakes or the store starts after being down (never "missed"). You can change how often, pause it or change what it may read. Name and wording are fixed; it cannot be deleted.
- Like any task it runs only after you approve it (changing interval or access asks again). Until then Home says it is waiting for your OK and shows no made-up topics.
- Each run looks at what changed (new updates, what other tasks reported, open tasks) and anything its access allows, then writes **topics** (title and summary, linked to the update, task or run) and **to-dos** (input, review or to do). It never adds a to-do that is already open.
- The refresh button runs it now. If a run cannot finish, Home says why with a link to that run's chat; the last good topics and time stay. A chat model that is simply off is not a failure.
- To keep it running while Margin is closed, turn on the [background watcher](WATCHER.md).
- Code: `store/src/chatstore/catchup.py` (job, tools, `catchup.json`), `catchup_routes.py` (`GET /api/catchup`, `POST /api/catchup/run|seen`).

[![How Catch me up and the task list put items on Home](images/home-01-what-lands-on-home.png)](images/home-01-what-lands-on-home.svg)

Left: a scheduled task that writes topics and to-dos. Right: the list the assistant keeps. Pink states wait for you. Code: `catchup.py`, `tasks.py` (`STATUSES`), `ui/apps/chat/src/lib/components/app/home/`.

## Systems

The full control panel: the model activity chart, Chat model (Configure, Change model), Chat store, Background watcher, Sandbox machine, Traces, Web search, Approvals and Logs (`#/systems`). You can start, stop or restart the chat model and store (through `ONLY=store|model ./run.sh`), start, stop or reset the sandbox, open Docker and open the logs. It runs in the desktop app, so it works even when the store or model is down. Stopping the model also takes the page away (llama-server serves it); the app shows its loading screen, and the menu can start the model again. Code: `desktop/services/controller.js`, IPC `desktop:services`, the **Services** menu.

Under Chat model > Configure, **Free memory when idle** (default 10 minutes, or never) unloads the model when no request has come for that long. The next message loads it again, so that one is slower. It needs a llama-server with `--sleep-idle-seconds`. Margin watches the model through `/metrics`, which does not keep it awake, and reads `/slots` only when something ran.

**The model activity chart (C-237).** The store records the model's speed every 2 seconds and keeps 30 days (`store/src/chatstore/model_activity.py`): the last 24 hours raw, older time one row per minute (peak speed, mean context) in `model-activity.log`. Time with nothing recorded stays a gap ("Not recording"). The expand button opens `/systems/activity` (a full page; a dialog until C-390) with 1m / 10m / 1h / 24h ranges and a date-range picker (C-280, `ActivityRangePicker.svelte`) for any days of the last 30. A range is whole local days, at most 30 (a longer pick is cut to 30 with a sentence), drawn still, with "Recorded N% of the time". A range reaching today refreshes every 30 s. Route: `GET /api/model/activity?window=&points=&end=` (`end` unix seconds; a future `end` means now; older than 30 days is refused).

**The wait for the first word (C-316).** The dialog shows, for the chart's range, Wait for the first word (typical = median, slowest 10%), Fastest and Slowest first word (with time, new tokens and "paused or asleep" when flagged).
- Chat sends only, from the request leaving the chat page to the first readable word. The page times each request (`utils/wait-probe.ts`) and reports numbers to `POST /api/model/waits` (`store/src/chatstore/model_first_word.py`; kinds send / tool-step / compaction / continue / other; never text).
- A smaller card, "Reading the new text, every request", keeps llama-server's own timing line (`prompt eval time = X ms / N tokens`, tailed every 2 s from `llama-server.log` by `model_waits.py`), including background jobs, split by new tokens (under 200, 200 to 2,000, 2,000 to 8,000, 8,000 to 20,000, over 20,000).
- A chip above the chart swaps the speed lines for one dot per chat send (`WaitChart.svelte`).
- Typical is the median and slowest 10% the 90th percentile, never the average. A wait over 10 s at under 10 tokens a second (the Mac slept, the model paused) is flagged, left out of both, and still shown as the slowest.
- Kept 30 days; read via `GET /api/model/waits?window=&end=`; `waitNumbers()` in `utils/model-waits.ts` words the cards.

**Ask about these numbers (C-317).** One button opens a new chat whose first message (`askNumbersMessage()` in `utils/ask-numbers.ts`) holds the range, writing speed, the same card words, request counts and flagged sends, and asks what is normal, what is slow and what cannot be known (no guessing why a request was slow; thinking time is not slow hardware). Numbers only, never chat text. The chat footer's speed is tokens over decode time only.

## Tasks

Code: `store/src/chatstore/tasks.py`. Tools: `task_add/list/update/delete`.

- The assistant keeps a list of what it is doing for you and hands work back **for review**, with a note. Only you can close a task, or send it back with a comment.
- A task can say where it came from (`source`, e.g. "email from a recruiter"). There is no email connector yet, so such a task appears only once something adds it.
- "Do it in the background" makes a one-time job you approve in the native dialog; its report comes back as the task's review note.

## Made for you

Code: `store/src/chatstore/artifacts.py`. On Home these are files in the sandbox's `/work`; "See all" opens the side panel's Files tab (in a chat it shows that chat's own folder, with Show in Finder in the desktop app: [DESKTOP](DESKTOP.md#work-beside-the-chat-files-board-and-the-browser)). Read-only. Paths that leave the folder are refused. Every file is shown as a picture or plain text inside a CSP sandbox, so nothing in it can run.

## Real-app check

`desktop/test/home-model.mjs` (needs a real model). When first made it passed 28 of 29; it has not been re-run since Home changed (Needs you, Pinned chats, the one-time note). It showed: add task, do it, hand back for review, Send back and Looks good worked; a job waiting for approval appeared; a Home task ran in the background after native approval (`HOME_42`); the sandbox and store restarted from their rows. **The one failure:** clicking Home in a collapsed sidebar in a brand-new profile (the page opens by address and from the cards).
