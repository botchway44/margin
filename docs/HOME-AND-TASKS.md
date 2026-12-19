# Home, tasks, activity and the control panel

The Home page, the task list the assistant keeps, files made for you, and the services control panel.

Back to the [README](../README.md) or the [docs index](README.md).

## New chat screen

You see:

- a greeting;
- one quiet line when something is waiting for you;
- the message box;
- **Recent activity**: up to three cards, newest first. Things that need you come before the rest. A card can be tasks for you to review, jobs waiting for approval, unread updates, work in progress, or files I made.

A card opens the right place on Home.

## Home

Open it at `#/home`, or with Home in the sidebar.

- A greeting, then one line with live counts: "You have 7 to-dos and 4 topics to catch up on." A small chip says when **Catch me up** last really ran ("Updated 12 minutes ago"), and a click runs it now.
- **For you**: what needs an answer or an approval, as cards. Each has one button that opens the chat or page where you deal with it. Three show at first; "Show N more" shows the rest.
- **Catch up**: the topics **Catch me up** wrote (see below). A card opens the update, task or run it came from, and counts as seen. Before Catch me up has ever run, this shows the unread updates grouped by task instead, and nothing says "Updated".
- **Needs you**: urgent updates from your scheduled tasks. They stay on Home until you open, finish (the check) or postpone (the clock) them. It shows the newest three, then "+N more", and there is no such row when nothing is urgent. The greeting counts them first ("2 urgent items need you."). Code: `HomeNeedsYou.svelte`, `NeedsYouCard.svelte`.
- Below, closed at first: On my list, Scheduled tasks, Made for you, Recent chats. Most have a "See all". A **Pinned chats** group sits above Recent chats, open, only while some chat is pinned.
- Once, after an upgrade, Home can show a small note that "This is my own Mac" is on, with a button to Settings > Tools and a close button. Closing it, or opening Settings from it, hides it for good ([SECURITY](SECURITY.md#this-is-my-own-mac)). Other one-time notices (a model Margin picked for you, a model switch, "no model set up") use the same place at the top.
- One **Systems** row shows whether the model and the store run, and says so in plain words when something is stopped. It opens the Systems page.

## Catch me up

Home's to-dos and topics are made by a built-in scheduled task, **Catch me up**. It is on the Scheduled page like any task and its runs are in Runs.

- It runs every 2 hours, and when the Mac wakes or the store starts after being down (however late: it is never "missed"). Change how often it runs, pause it or change what it may read on its Scheduled page. Its name and wording are fixed and it cannot be deleted.
- Like any task it runs only after you approve it (the app's own dialog; changing the interval or access asks again). Until then Home says "Catch me up is waiting for your OK" with one button, and shows no made-up topics.
- Each run looks at what changed (new updates, what other tasks reported, open tasks) and anything its access lets it read, then writes **topics** (a short title and summary, linked to the update, task or run it came from) and **to-dos** (input, review or to do) on your list. It never adds a to-do that is already open.
- The refresh button on Home runs it now ("Checking..."). If a run cannot finish, Home says why in plain words with a link to that run's chat; the last good topics and time stay. A chat model that is simply off is not counted as a failure.
- To keep it running while Margin is closed, turn on the [background watcher](WATCHER.md).
- Store: `store/src/chatstore/catchup.py` (job, tools, `catchup.json`), `catchup_routes.py` (`GET /api/catchup`, `POST /api/catchup/run|seen`). Tests: `store/tests/jobs/test_catchup.py`, `ui/apps/chat/tests/unit/home-brief.test.ts`, and the real-app check `desktop/test/catchup.mjs`.

## The picture: how things land on Home

[![How Catch me up and the task list put items on Home](images/home-01-what-lands-on-home.png)](images/home-01-what-lands-on-home.svg)

Two sources feed Home. The left one is a scheduled task that writes topics and to-dos. The right one is the list the assistant keeps. The pink states are the ones that wait for you.

Where in the code: `store/src/chatstore/catchup.py`, `catchup_routes.py`, `tasks.py` (`STATUSES`), `ui/apps/chat/src/lib/components/app/home/` (`ForYouCard.svelte`, `HomeOverview.svelte`).

## Systems

The full control panel: the model activity chart, Chat model (with Configure and Change model), Chat store, Background watcher, Sandbox machine, Traces, Web search, Approvals and Logs. Open it from the sidebar or from the Systems row on Home (`#/systems`).

**The model activity chart (C-237).** The store records the model's speed every 2 seconds and keeps 30 days (`store/src/chatstore/model_activity.py`): the last 24 hours as raw samples, older time as one row per minute (peak speed, mean context) in the same `model-activity.log`. Time with nothing recorded stays a gap ("Not recording"). The small chart on the Systems page is live. Its expand button opens the Model activity page (`/systems/activity`, a full page with a Systems breadcrumb as the way back; it was a dialog until C-390), which has the 1m / 10m / 1h / 24h ranges for now and one date-range picker (C-280, `ActivityRangePicker.svelte`: a button that reads "8 Dec to 12 Dec", the year only when the two dates are in different years, opening a calendar popover with Today / 7 days / 30 days and a month grid; first tap is the first day, second tap the last, the same day twice is one day) for any days of the last 30: a range is whole local days, midnight to midnight, at most 30 days (a longer pick is cut to 30 with a sentence saying so), drawn still (`DayChart.svelte`, with dated marks over a day), with "Recorded N% of the time". A range that reaches today asks up to now and refreshes every 30 s; the chart and the percentage use the end of the last answer. The store route takes an optional `end` (`GET /api/model/activity?window=&points=&end=`, unix seconds; a future `end` means now, older than 30 days is refused with a sentence). The day maths is `utils/activity-days.ts`, the range maths (the 30-day cap, the request, the label, the two-click rules) is `utils/activity-range.ts`, the calendar grid and keyboard moves are `utils/calendar-grid.ts`, and the chart geometry is `utils/day-chart.ts`.

**The wait for the first word (C-316).** Under the three writing cards the big dialog shows, for the same range the chart shows: Wait for the first word (typical = median, slowest 10%), Fastest first word and Slowest first word (with the time it happened, the new tokens and "paused or asleep" when flagged). They count chat sends only, from the request leaving the chat page to the first word you can read: the chat page times each request (`utils/wait-probe.ts`, set up in `ChatService.sendMessage`) and reports numbers to `POST /api/model/waits` (`store/src/chatstore/model_first_word.py`, `model-first-word.log`, kinds send / tool-step / compaction / continue / other, never text). Under them a smaller card, "Reading the new text, every request", keeps llama-server's own timing line (`prompt eval time = X ms / N tokens`, tailed every 2 s from `llama-server.log` by `model_waits.py`; `model-waits.log`: time, new tokens, ms), including background jobs, and the split by how many new tokens (under 200, 200 to 2,000, 2,000 to 8,000, 8,000 to 20,000, over 20,000) opens only when pressed. A chip "Wait for the first word" above the chart swaps the speed lines for one dot per chat send (`WaitChart.svelte`; faint rings for paused ones, a readout of first word, writing speed and total). Typical is the median and slowest 10% the 90th percentile, never the average: a wait over 10 s at under 10 tokens a second (the Mac slept, the model paused) is flagged, left out of both, and still shown as the slowest. Everything is kept 30 days and read through `GET /api/model/waits?window=&end=`; `waitNumbers()` in `utils/model-waits.ts` is the one place that words the cards. Test: `desktop/test/model-waits.mjs` (a real throwaway store and a production build, at 1440, 1024, 768 and 390). **Ask about these numbers (C-317).** After the cards, one button, "Ask the model about these numbers", opens a new chat (the send creates it, as on the new-chat screen) whose first message is built by `askNumbersMessage()` in `utils/ask-numbers.ts`: the range, writing speed, the same words as the cards (`waitNumbers()`), request counts, how many chat sends were flagged paused or asleep, and the request to say what is normal, what is slow and what cannot be known (no guessing why a request was slow; thinking time is not slow hardware). Numbers only, never chat text; an empty range says "No requests recorded yet". The dialog closes. Test: `desktop/test/ask-numbers.mjs` (1440, 1024, 768, 390) and `tests/unit/ask-numbers.test.ts`. The chat footer's speed is tokens over decode time only; its tooltips say so.

## Tasks

Tasks live in `store/src/chatstore/tasks.py`. The tools are `task_add/list/update/delete`.

- The assistant keeps a list of what it is doing for you. It hands work back **for review**, with a note.
- Only you can close a task, or send it back with a comment.
- A task can say where it came from (`source`, for example "email from a recruiter"). There is no email connector yet, so a task from an email appears only once something adds it.
- "Do it in the background" makes a one-time job. You approve it in the native dialog. Its report comes back as the task's review note.

## Made for you

Code: `store/src/chatstore/artifacts.py`.

- On Home these are files in the sandbox's `/work`. "See all" opens the side panel's Files tab. Inside a chat, the Files tab shows that chat's own folder as a folder browser, with Show in Finder in the desktop app ([DESKTOP](DESKTOP.md#work-beside-the-chat-files-board-and-the-browser)). You can only read them.
- Paths that leave the folder are refused.
- Every file is shown as a picture or as plain text, inside a CSP sandbox, so nothing in it can run.

## Systems: the control panel

Code: `desktop/services/controller.js`, IPC `desktop:services`, and the **Services** menu.

You can:

- start, stop or restart the chat model and the chat store (through `ONLY=store|model ./run.sh`);
- start, stop or reset the sandbox;
- open Docker;
- open the logs.

Good to know:

- It runs in the desktop app, so it works even when the store or the model is down.
- Stopping the model also takes the page away, because llama-server serves it. The app shows its loading screen, and the menu can start the model again.
- A live chart of the model's tokens per second ([Liveline](https://benji.org/liveline)) sits on top.

## Real-app check

The check is `desktop/test/home-model.mjs`, which needs a real model running. The result written down when it was first made was 28 of 29 checks passing; it has not been re-run for this update, and Home has changed since (Needs you, Pinned chats, the one-time note). What it found then:

- The model added a task, did it, and handed it back for review with a note. Send back and Looks good both worked.
- A job waiting for approval showed up.
- A task added on Home ran in the background after the native approval. It came back with `HOME_42`.
- The sandbox was stopped and started from its row. The store was restarted from its row (a new process answered).
- **The one failure:** clicking Home in a collapsed sidebar in a brand-new profile. The page itself opens by address and from the cards.
