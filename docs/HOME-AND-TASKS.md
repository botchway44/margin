# Home, tasks, activity and the control panel

The Home page, the task list the assistant keeps, files made for you, and the services control panel. Back to the [README](../README.md).

- **New chat screen:** a greeting, one quiet line when something waits for you, the message box, and **Recent activity**: up to three cards (tasks for you to review, jobs waiting for approval, unread updates, work in progress, files I made), newest first, what needs you ahead of the rest. A card opens the right place on Home.
- **Home** (`#/home`, the sidebar's Home): rows with an icon, a title, one line, a status and one action, as **one list or two columns** (the switch is saved with the settings). Search plus filters: To review, My list, Scheduled, Files, Updates, Systems. Clicking a row opens its detail. Clicking an update opens it and links to its task or job.
- **Tasks** (`store/src/chatstore/tasks.py`, tools `task_add/list/update/delete`): the assistant keeps a list of what it is doing for you and hands work back **for review** with a note. Only you can close it or send it back with a comment. A task can say where it came from (`source`, e.g. "email from a recruiter"). There is no email connector yet: a task from an email appears once something adds it. "Do it in the background" makes a one-time job, which you approve in the native dialog. Its report comes back as the task's review note.
- **Made for you** (`store/src/chatstore/artifacts.py`): files in the sandbox's `/work`, read-only. Paths that leave the folder are refused. Every file is served as a picture or plain text under a CSP sandbox, so nothing in it can run.
- **Systems is a control panel** (`desktop/services/controller.js`, IPC `desktop:services`, the **Services** menu): start, stop or restart the chat model and the chat store (through `ONLY=store|model ./run.sh`); start, stop or reset the sandbox; open Docker; open the logs. It runs in the desktop app, so it works while the store or the model is down. Stopping the model also takes the page away (llama-server serves it). The app shows its loading screen, and the menu can start the model again. A live chart of the model's tokens per second ([Liveline](https://benji.org/liveline)) sits on top.
- Real-app check (`desktop/test/home-model.mjs`, the real Qwen model, 28/29):
  - The model added a task, did it and handed it back for review with a note. Send back and Looks good worked.
  - A job waiting for approval showed up.
  - A task added on Home ran in the background after the native approval and came back with `HOME_42`.
  - The sandbox was stopped and started from its row, and the store was restarted from its row (a new process answered).
  - **The one failure:** clicking Home in a collapsed sidebar in a brand-new profile. The page itself opens by address and from the cards.
