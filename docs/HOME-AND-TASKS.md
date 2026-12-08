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

- A greeting, then one line with live counts: "You have 7 to-dos and 4 topics to catch up on." A small chip says when it was updated and refreshes on click.
- **For you**: what needs an answer or an approval, as cards. Each has one button that opens the chat or page where you deal with it. Three show at first; "Show N more" shows the rest.
- **Catch up**: your scheduled tasks' unread updates, one card for each task. A card opens the newest run.
- Below, closed at first: On my list, Scheduled tasks, Made for you, Recent chats, each with a "See all".
- One **Systems** row shows whether the model and the store run, and says so in plain words when something is stopped. It opens the Systems page.

## Systems

The full control panel: the model activity chart, Chat model, Chat store, Sandbox machine, Traces, Web search, Approvals and Logs. Open it from the sidebar or from the Systems row on Home (`#/systems`).

## Tasks

Tasks live in `store/src/chatstore/tasks.py`. The tools are `task_add/list/update/delete`.

- The assistant keeps a list of what it is doing for you. It hands work back **for review**, with a note.
- Only you can close a task, or send it back with a comment.
- A task can say where it came from (`source`, for example "email from a recruiter"). There is no email connector yet, so a task from an email appears only once something adds it.
- "Do it in the background" makes a one-time job. You approve it in the native dialog. Its report comes back as the task's review note.

## Made for you

Code: `store/src/chatstore/artifacts.py`.

- These are files in the sandbox's `/work`. You can only read them.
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

The check is `desktop/test/home-model.mjs`, with the real Qwen model. It passed 28 of 29.

- The model added a task, did it, and handed it back for review with a note. Send back and Looks good both worked.
- A job waiting for approval showed up.
- A task added on Home ran in the background after the native approval. It came back with `HOME_42`.
- The sandbox was stopped and started from its row. The store was restarted from its row (a new process answered).
- **The one failure:** clicking Home in a collapsed sidebar in a brand-new profile. The page itself opens by address and from the cards.
