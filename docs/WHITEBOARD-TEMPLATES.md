# Whiteboard (and its templates)

## The Board tab

Each chat can have a whiteboard in the side panel, drawn with [Excalidraw](https://excalidraw.com) (MIT). Open it from the **+** in the tab row, with Option+Cmd+B, or type `/board`. One board per chat; closing the tab keeps the drawing. A phone has no side panel, so no board.

- Saves one second after you stop (`SAVE_AFTER_MS` in `ui/apps/chat/src/lib/components/app/board/Board.svelte`) to `board.excalidraw` in the chat's folder.
- The top-left menu saves a PNG, SVG or JSON copy as a new file in the chat's files; it never replaces a file.
- Select shapes and the button under the board reads **Ask about this shape**; with nothing selected, **Get feedback**. Either puts a card in the message box. Nothing is sent until you send the message.
- The assistant can open the board, read it, add shapes and take shapes off. Adding is allowed; changing or removing what you drew asks first. [SECURITY](SECURITY.md#the-whiteboard) says what the board never does (no outside request; embedded frames dropped).

<picture><source media="(prefers-color-scheme: dark)" srcset="images/board.png"><img alt="The Board tab beside a chat, with a four-step plan and a budget box drawn on it" src="images/board-light.png"></picture>

## Templates

A template gives the whiteboard a starting prompt and, optionally, a starter drawing. No template means a blank board.

- `/board` and `/interview` in the `/` list name every template (shipped and yours).
- `/interview [name]` adds that template's instructions to the chat's system message and does not open the board. `/board [name]` opens the Board tab and, with a name, also draws the starter layout on an empty board (never over a drawing) and adds the instructions. On a new chat, `/board` makes the chat first, then opens its board.

| Name | For |
|---|---|
| `interview` | A whiteboard interview on any topic |
| `system-design` | Requirements, scale, API, data, design, deep dives, trade-offs, with a rubric |
| `architecture-review` | Risks and missing parts in an architecture you draw |
| `flowchart` | A process with no dead ends |
| `wireframe` | A screen as boxes |
| `brainstorm` | Gather ideas, group them, pick what to try |

They live in `templates/board/<name>/` in the app and are read-only.

## Your own

Make `templates/board/<name>/` in the Margin data folder (lower-case letters, digits, hyphens, at most 40 characters). The same name as a shipped one replaces it.

- `prompt.md` (required): front matter with `title` (80 characters at most) and a one-line `description` (200), then the prompt (8,000 characters).
- `start.excalidraw` (optional): 1 MB and 5,000 elements at most.

```
---
title: Pitch review
description: Practise a five-minute pitch with a diagram.
---
Ask who the pitch is for. Call board_read before you give feedback...
```

A starter drawing never keeps iframes, embeds, links or generation data. A template that is too big, nested too deeply, not text, titleless or with a layout that does not open is skipped silently (the shipped one of that name is used). Links are never followed.

## What the assistant can do on the board

Five tools with their own levels under Connectors, Whiteboard:
- `board_show`, `board_hide`, `board_read`: Always allow. Show and hide only open or close the Board tab (the drawing stays saved).
- `board_edit`: Always allow for what it adds and for changing what it added; Needs board_remove's approval for your own shapes.
- `board_remove`: Needs approval.

See [SECURITY](SECURITY.md).
