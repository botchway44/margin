# Memory: a student's notebook

Margin's memory is built like a good student's notebook. A student takes notes while the class runs, writes a short summary of each lesson, and reviews the notes later. When a question comes up, the student looks it up and does not try to hold everything in mind. The model has a small working memory (its context window), so Margin does the same.

[![What Margin remembers and who writes each piece](images/mem-01-layers.png)](images/mem-01-layers.svg)

| The student | In Margin | What it is |
|---|---|---|
| Takes notes as you work | **Pins** | Short facts kept in front of the model in that chat. You pin by hand (select words, press Pin, or type `/pin`). Margin also pins some as the chat goes, with an Undo under the reply. |
| Writes a short summary of each lesson | **Summaries** | When a chat nears full (70% by default), the old part is folded into a short summary, and the exact words are kept in a file. |
| Reviews the notes later | **A daily job, "Learn from my chats"** | Once a day, when the model on your Mac is idle (no chat for 10 minutes; if your Mac was off or asleep it catches up the next time it is idle), it reads the pins and notes of chats you used in the last 14 days and adds lasting facts about you (goals, how you like to work). It skips private chats and chats whose "learn from this chat" switch is off. |
| Looks things up when needed | **The notebook** | Every chat is also written down, page by page, and the model can search it for an old detail. |

- **Where it lives.** On your Mac, in `~/.margin`. Each chat has its own folder for its pins, summaries and notebook. One shared folder holds what Margin learned about you. A prompt reads only that shared folder, the current chat's folder and, for a chat in a project, that project's notes. Another chat's or project's notes are never read.
- **See and change it.** The Memory page shows each chat's pins, which you can edit or remove, and the lines about you, which you can open and remove. Every change the daily job makes keeps the old text and has an Undo.
- **You decide what is added.** A line goes in by itself only if it is your own words from a chat outside a project. Anything else is shown to you to accept or decline. The job is a scheduled job, so it waits for your approval like any other.
- **Privacy.** Automatic pins skip dates of birth, ID, passport, bank and card numbers, passwords and health details. You can still pin them by hand. Pins took the place of per-chat `notes.md` files. Older chats may still have one, and the daily job still reads it. The daily job and the pin observer use only the small model on your Mac, and never send chat text to Claude or Codex. If your summary writer is Claude or Codex, they do not run.
- **Limits.** One chat holds at most 30 pins, 500 characters each and 6,000 in all. Summaries are written by a small local model by default. If you choose Claude or Codex as the writer, the text being summarized leaves your Mac.
- **Not done yet.** Summaries are still written when you hit the limit, so a long chat can pause for it. Writing the summary early in the background is planned, and only its rules exist so far. Search has only been measured on small made-up chats so far (12 planted facts, and a 6-question check on the real model; see [NOTEBOOK.md](NOTEBOOK.md)).

More: [ARCHITECTURE-MEMORY.md](ARCHITECTURE-MEMORY.md) (the map, with six pictures), [NOTEBOOK.md](NOTEBOOK.md), [plans/pins.md](plans/pins.md) and [plans/memory-v2.md](plans/memory-v2.md).
