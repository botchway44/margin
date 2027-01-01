# Memory: a student's notebook

Margin's memory works like a good student's notebook: notes while class runs, a short summary of each lesson, review later, look things up when a question comes. The model's working memory (its context window) is small, so Margin does the same.

[![What Margin remembers and who writes each piece](images/mem-01-layers.png)](images/mem-01-layers.svg)

| The student | In Margin | What it is |
|---|---|---|
| Takes notes as you work | **Pins** | Short facts kept in front of the model in that chat. Pin by hand (select words and press Pin, or `/pin`); Margin also pins some as the chat goes, with an Undo. |
| Summarises each lesson | **Summaries** | When a chat nears full (70% by default), the old part is folded into a short summary and the exact words are kept in a file. |
| Reviews later | **Daily job "Learn from my chats"** | Once a day when the model is idle (no chat for 10 minutes; catches up after sleep), it reads pins and notes of chats used in the last 14 days and adds lasting facts about you. Skips private chats and chats with "learn from this chat" off. |
| Looks things up | **The notebook** | Every chat is also written down page by page; the model can search it for an old detail. |

- **Where it lives.** `~/.margin`. Each chat has its own folder (pins, summaries, notebook); one shared folder holds what Margin learned about you. A prompt reads only that shared folder, the current chat's folder and, in a project, that project's notes. Another chat's or project's notes are never read.
- **Which folders and project the model is told about.** At the start of a chat's text there is one list, "Folders of this chat": the project the chat is in and the names (never the messages) of its other chats, the working folder, the folders that are open to the model, and the folders that are attached but ask first. Each folder's section follows, headed with its name and "working", "open" or "ask first". "Here", "this folder" and "status" mean the working folder; the list also tells the model to say which folder a file is from when two folders have a file of the same name, and not to touch anything outside these folders unless you ask. In the app the working folder is the chat's own outside folder, else the first open attached folder. The terminal tool (`margin-cli`) also names the folder you started it in, which is then the working folder, and tells the model that an ask-first folder is approved in the terminal. A folder at "ask first" is listed by its path only: nothing inside it is read to describe it.
- **See and change it.** The Memory page shows each chat's pins (edit or remove) and the lines about you (open and remove). Every change the daily job makes keeps the old text and has an Undo.
- **You decide what is added.** A line goes in by itself only if it is your own words from a chat outside a project. Anything else is shown to you to accept or decline. The job is a scheduled job, so it waits for your approval like any other.
- **Privacy.** Automatic pins skip dates of birth, ID, passport, bank and card numbers, passwords and health details (you can still pin them by hand). The daily job and pin observer use only the small model on your Mac and never send chat text to Claude or Codex; with Claude or Codex as summary writer they do not run. Pins replaced per-chat `notes.md` files; older chats may keep one, and the daily job still reads it.
- **Limits.** 30 pins per chat, 500 characters each, 6,000 in all. Summaries use a small local model by default; if you choose Claude or Codex, the text being summarized leaves your Mac.
- **Not done yet.** Summaries are written when you hit the limit, so a long chat can pause; writing early in the background is planned (only its rules exist). Search has been measured only on small made-up chats ([NOTEBOOK.md](NOTEBOOK.md)).

## Hybrid search (experimental, off by default)

Margin's search finds chats by the words you type. Hybrid search also finds chats by what they mean, using a small local model (a 37 MB download, run on the CPU, nothing leaves your Mac).

To turn it on, open Settings > Search, switch on **Search by meaning too**, then press **Download the model (37 MB)**. Switch it off in the same place; **Remove saved search data** (shown while the switch is off) deletes what it built. It is experimental: in the maintainer's benchmark it found more of the relevant text, but it has not been shown to make the model's answers better, so do not expect better answers from it.

More: [NOTEBOOK.md](NOTEBOOK.md), [ARCHITECTURE.md](ARCHITECTURE.md).
