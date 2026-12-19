# Whiteboard (and its templates)

## The Board tab

Each chat can have a whiteboard in the side panel, drawn with [Excalidraw](https://excalidraw.com) (MIT). Open it from the **+** in the panel's tab row, with Option+Cmd+B, or by typing `/board`. There is one board per chat: opening it again selects the same tab, and closing the tab keeps the drawing. A phone has no side panel, so no board.

- It saves by itself one second after you stop (`SAVE_AFTER_MS` in `ui/apps/chat/src/lib/components/app/board/Board.svelte`), and the drawing is a file, `board.excalidraw`, in the chat's folder on your Mac.
- The menu at its top left saves a PNG, SVG or JSON copy as a new file in the chat's files. It never replaces an existing file.
- Select shapes and the button under the board reads **Ask about this shape** (or **Ask about 3 shapes**); with nothing selected it reads **Get feedback**. Either puts a card in the chat's message box. Nothing is sent until you send the message.
- The assistant can open the board, read it, add shapes, and take shapes off. Adding is allowed; changing or removing what you drew asks you first. The tools and levels are listed at the end of this page, and [SECURITY](SECURITY.md#the-whiteboard) says what the board never does (it makes no outside request, and drops embedded frames from any board file).

<picture><source media="(prefers-color-scheme: dark)" srcset="images/board.png"><img alt="The Board tab beside a chat, with a four-step plan and a budget box drawn on it" src="images/board-light.png"></picture>

## Templates

A template gives a chat's whiteboard a starting prompt for the assistant and, if the template has one, a starter drawing. With no template the board starts blank.

## Start one

- The `/board` and `/interview` entries in the `/` list name every template you can use (shipped and your own).
- `/interview` adds the built-in generic interview to the chat's system message, and nothing else: it does not open the board. `/interview system-design` adds that template's instructions the same way; use `/board system-design` to open the board and draw its starter layout too.
- `/board` and `/board flowchart` are in the `/` list: they open the Board tab, and with a name they also draw the template's starter layout on an empty board (a board with a drawing on it is never replaced) and add the template's instructions to the chat.

## The templates Margin ships

| Name | For |
|---|---|
| `interview` | A whiteboard interview on any topic |
| `system-design` | Requirements, scale, API, data, design, deep dives, trade-offs, with a rubric at the end |
| `architecture-review` | Risks and missing parts in an architecture you draw |
| `flowchart` | A process with no dead ends (starts with a Start, Step and End) |
| `wireframe` | A screen as boxes (starts with a header, content and action) |
| `brainstorm` | Gather ideas, group them, pick what to try |

They live in `templates/board/<name>/` in the app and are read-only.

## Your own

Make a folder in the Margin data folder: `templates/board/<name>/`. The name is lower-case letters, digits and hyphens, at most 40 characters. A template of the same name as a shipped one replaces it.

- `prompt.md` (required): front matter with a `title` (80 characters at most) and a one-line `description` (200 at most), then the prompt (8,000 characters at most).
- `start.excalidraw` (optional): an Excalidraw file, 1 MB at most and 5,000 elements at most.

```
---
title: Pitch review
description: Practise a five-minute pitch with a diagram.
---
Ask who the pitch is for. Call board_read before you give feedback...
```

A template's starter drawing never keeps iframes, embeds, links or generation data. A template that is too big, nested too deeply to read, is not text, has no title, or has a layout that does not open is skipped without a message, and the shipped one of that name (if there is one) is used. Links are never followed (not a linked template folder, a linked `templates` folder, or a linked file).

## What the assistant can do on the board

Five tools, with their own levels under Connectors, Whiteboard: `board_show` (Always allow: it only opens the Board tab for this chat, so the model can show you the board when you ask to see it), `board_hide` (Always allow: it only closes the Board tab when you ask; the drawing stays saved and the board tools keep working on it), `board_read` (Always allow), `board_edit` (Always allow for what it adds and for changing what it added; Needs board_remove's approval for the person's own shapes) and `board_remove` (Needs approval). See [SECURITY](SECURITY.md).
