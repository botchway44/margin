"""The diagrams of docs/ARCHITECTURE-MEMORY.md. Same look as diagrams.py (shared helpers in style.py); registered there.

Every box was checked against the code named under the picture in the doc. What is only planned (memory v2, docs/plans/memory-v2.md) is
drawn dashed and labelled "planned", never as built.
"""

from __future__ import annotations

from collections.abc import Callable

from style import C, MONO, Box, Canvas, elbow, hl


def memory_layers() -> Canvas:
    c = Canvas("What Margin remembers, and who writes each piece", "Thirteen pieces of memory, grouped by who writes them. Solid boxes are on this Mac's disk. Dashed grey boxes live only in the open browser tab and are forgotten on a reload.")
    W, XS = 350, [40, 425, 810]
    top = 150
    heads = [("Fixed code writes it", "No model. Same result every time."), ("A model writes it", "A summary, so it can be wrong."), ("You write it", "The assistant may also edit these files.")]
    for x, (h, n) in zip(XS, heads):
        c.text(x, top + 20, h, 23, 400, C["ink"], "Georgia, serif")
        c.text(x, top + 42, n, 13, 400, C["mute"])
    cols: list[list[tuple[str, str, str, str | None]]] = [
        [("Notebook log", "Every message, once, after each answer. chats/<chat>/notebook/", "white", None),
         ("Episode files", "The folded words, word for word, at a compaction. chats/<chat>/episodes/", "white", None),
         ("Actions ledger", "One line per tool call, built from the messages. episodes/ledger-NN", "white", None),
         ("Long tool results", "Over 6000 characters: saved whole in ~/.margin/outputs/ for 30 days.", "white", None)],
        [("Summary notes", "Written at a compaction. Kept on the compaction node in chats.db. A small model on this Mac, unless you pick Claude or Codex.", "primary", "triangle"),
         ("Notebook page summaries", "Optional, 60 words a page, only while the chat model is idle. pages/NNNN.summary.txt", "white", None),
         ("Claude merge of episodes", "Optional, after the 2nd compaction. episodes/consolidated.md", "white", "triangle")],
        [("Learning notes", "rules.md, progress.md, notes.md in me/ (every chat) and in the chat's own folder.", "white", None),
         ("Folder notes", "NOTES.md for an opened project folder, edited by the assistant.", "white", None),
         ("Pinned facts", "/pin <fact>: kept word for word in every request of that chat. Up to 30.", "white", None)],
    ]
    bottoms = []
    for x, specs in zip(XS, cols):
        y = top + 66
        for t, b, st, sh in specs:
            bx = c.box(x, y, W, None, t, b, st, title_size=18)
            if sh:
                c.shape(x + W - 26, y + 26, sh)
            y = bx.y + bx.h + 12
        bottoms.append(y)
    ty = max(bottoms) + 30
    c.text(40, ty, "Only in the browser tab", 23, 400, C["ink"], "Georgia, serif")
    c.text(40, ty + 22, "Rebuilt or lost when the page reloads. Nothing here is written to disk.", 13, 400, C["mute"])
    row = c.row(ty + 40, W, XS, [("Mid-run summary", "Inside one long run, at 70% of the window. Replaces the older part of that request only.", "grey"), ("Trimmed tool results", "Old tool results swapped for a stub so a request stays under 85% of the window.", "grey"), ("Frozen tool list", "The tool text, fixed at the first request of a chat. A compaction does not refresh it.", "grey")], dashed=True, title_size=18)
    c.legend(40, row[0].y + row[0].h + 38, [("white", "on disk"), ("grey", "browser tab only (dashed)"), ("shape:triangle", "text can leave this Mac if you choose it")], "Key")
    return c


def compaction_steps() -> Canvas:
    c = Canvas("One compaction, step by step", "What a compaction keeps, what it folds, who writes the summary and what is saved. Terracotta is the main path, dark boxes are decisions.")
    W, RX, RW = 520, 640, 520
    s1 = c.box(40, 150, W, None, "Over 70% of the window before a send?", "The page estimates the size of the chat.", "dark", title_size=18)
    no = c.box(RX, s1.y, RW, s1.h, "Send as it is", "No compaction. The notebook still records each answer.", "grey", title_size=18)
    s2 = c.box(40, s1.y + s1.h + 56, W, None, "1  Cut", "Keep the newest steps as written: at most 5, and at most 3000 tokens. A step is a message of yours, or an answer with its tool results, never split. Everything older is folded.", "primary")
    s3 = c.box(40, s2.y + s2.h + 56, W, None, "Earlier notes under 5000 tokens?", "The notes are the summary of earlier compactions.", "dark", title_size=18)
    yes = c.box(RX, s3.y - 40, RW, None, "Yes: keep them word for word", "A summary of only the new part is added below them, so old details cannot fade.", "white", title_size=18)
    nob = c.box(RX, yes.y + yes.h + 14, RW, None, "No: summarize it all again", "Lossy, but the notes never crowd out the chat. The words are still in the episode files.", "grey", title_size=18)
    s4 = c.box(40, max(s3.y + s3.h, nob.y + nob.h) + 56, W, None, "2  Summary writer", "Default: a small Gemma on this Mac. It sees only the words of system, user and assistant messages. Tool results are dropped before it reads.", "primary")
    c.shape(40 + W - 26, s4.y + 26, "check")
    alt = c.box(RX, s4.y, RW, s4.h, "Claude or Codex, if you choose it", "Same text only, but it leaves this Mac. You must tick allow external.", "red", title_size=18)
    c.shape(RX + RW - 26, s4.y + 26, "triangle")
    c.arrow([s1.b(), s2.t()], "main"); c.tag(40 + W / 2, (s1.y + s1.h + s2.y) / 2, "Yes", "dark")
    c.arrow(hl(s1.r(), no.l()), "dark"); c.tag(600, s1.y + s1.h / 2 - 20, "No", "dark")
    c.arrow([s2.b(), s3.t()], "main")
    c.arrow([(600, s3.y + s3.h / 2), (600, yes.y + yes.h / 2), yes.l()], "dark")
    c.arrow([(600, s3.y + s3.h / 2), (600, nob.y + nob.h / 2), nob.l()], "dark")
    c.arrow([s3.r(), (600, s3.y + s3.h / 2)], "dark", head=False)
    c.tag(600, yes.y + yes.h / 2, "Yes", "dark"); c.tag(600, nob.y + nob.h / 2, "No", "dark")
    c.arrow([s3.b(), s4.t()], "main")
    c.arrow(hl(s4.r(), alt.l()), "grey", dashed=True); c.tag(600, s4.y + s4.h / 2 - 20, "or", "plain")
    oy = s4.y + s4.h + 70
    ow = 360
    o1, o2, o3 = c.row(oy, ow, [40, 420, 800], [("3  The node, in the chat", "The notes text and how many steps were kept. In chats.db, in the chat itself.", "white"), ("3  Episode files", "The folded words word for word, and the summary. episodes/episode-NN.transcript.md and .summary.md. Sent without waiting.", "white"), ("3  Actions ledger", "One line per folded tool call, built by code with no model. episodes/ledger-NN. The newest lines stay on the node.", "white")])
    c.arrow([s4.b(0.5), (s4.x + W / 2, oy - 28)], "main", head=False)
    c.arrow([(o1.x + ow / 2, oy - 28), (o3.x + ow / 2, oy - 28)], "main", head=False)
    for o in (o1, o2, o3):
        c.arrow([(o.x + ow / 2, oy - 28), o.t()], "main")
    ay = oy + o1.h + 56
    a1, a2 = c.row(ay, 550, [40, 610], [("4  Optional: Claude merges the episodes", "From the 2nd compaction, only when its setting is on. It reads up to 300,000 characters and writes consolidated.md. Text leaves this Mac.", "red"), ("4  The next request is read early", "The page asks the model server to read the new start of the chat now. It is skipped when the model is busy, and then the next send pays for the re-read.", "grey")])
    c.shape(40 + 550 - 26, ay + 26, "triangle")
    for o in (o1, o2, o3):
        c.arrow([o.b(), (o.x + ow / 2, ay - 28)], "grey", head=False)
    c.arrow([(o1.x + ow / 2, ay - 28), (o3.x + ow / 2, ay - 28)], "grey", head=False)
    c.arrow([(a1.x + 275, ay - 28), a1.t()], "grey")
    c.arrow([(a2.x + 275, ay - 28), a2.t()], "grey")
    c.note(40, ay + a1.h + 30, "What the model reads after this is in the next picture.", 1100, 14)
    c.legend(40, ay + a1.h + 70, [("shape:check", "stays on this Mac"), ("shape:triangle", "can leave this Mac"), ("arrow:main", "always"), ("arrow:grey", "optional")], "Key")
    return c


def frame_after() -> Canvas:
    c = Canvas("What the model reads after a compaction", "The request in order, top to bottom. The start is the same text as before, so the model server's cache is kept. Everything from the summary down is read again.")
    LW, RX, RW = 560, 640, 520
    rows = [
        ("System message and tool list", "Principles, learning notes, folder notes, connectors, pinned facts, then the frozen tool list. The notes are read again at a compaction; unchanged notes give identical text.", "Notes up to 12% of the window. Pins up to 6000 characters. Folder notes up to 6000 characters.", "white"),
        ("The summary", "The node's text, under the line: This conversation was compacted.", "Earlier notes kept word for word up to 5000 tokens.", "primary"),
        ("The ledger lines", "What the tools did, newest last. A line ending in output_read id=... has its whole result saved.", "At most 20 lines, about 800 tokens. The frame caps them at 2500 tokens, oldest dropped first. A private tool leaves only its name.", "primary"),
        ("Where the originals are", "A hint: the folded words are in the episodes folder. Search them before saying you do not know.", "One short paragraph.", "primary"),
        ("The kept steps", "The last steps before the cut, exactly as written.", "At most 5 steps, 3000 tokens.", "tint"),
        ("The new messages", "Everything after the compaction, and your new message.", "Grows until the next compaction.", "tint"),
    ]
    y = 150
    boxes: list[Box] = []
    for t, b, lim, st in rows:
        h = max(c.measure(LW, t, b, title_size=18), c.measure(RW, "", lim, size=13))
        bx = c.box(40, y, LW, h, t, b, st, title_size=18)
        c.box(RX, y, RW, h, "", lim, "grey", size=13)
        boxes.append(bx)
        y += h + 14
    c.text(RX + 8, 150 - 12, "Size limits", 13, 700, C["ink"])
    cut_y = boxes[1].y - 7
    c.parts.append(f'<path d="M30,{cut_y:g} L1170,{cut_y:g}" stroke="{C["ink"]}" stroke-width="3" stroke-dasharray="10 7"/>')
    c.tag(600, cut_y, "cache kept above, re-read below", "dark")
    ey = y + 24
    why = c.box(40, ey, 1120, None, "Why a compaction is not free", "The cache holds the start of the request. A compaction changes the middle, so the server re-reads the summary, the kept steps and your new message. The page tries to read them early; when the model is busy it skips that.", "dark")
    c.legend(40, ey + why.h + 36, [("white", "the unchanged start"), ("primary", "added by the compaction"), ("tint", "your own messages"), ("grey", "size limit")], "Key")
    return c


class _Tree:
    """Folder tree rows for mem-04: a path in monospace, one line of what it is, solid when built, dashed when planned."""

    def __init__(self, c: Canvas, x: float, y: float, w: float) -> None:
        self.c, self.x, self.y, self.w = c, x, y, w

    def row(self, depth: int, name: str, note: str, planned: bool = False) -> None:
        c, h = self.c, 34
        x = self.x + depth * 22
        w = self.w - depth * 22
        fill, stroke = (C["grey_tint"], C["grey"]) if planned else ("#FFFFFF", C["line"])
        dash = ' stroke-dasharray="6 5"' if planned else ""
        c.parts.append(f'<rect x="{x:g}" y="{self.y:g}" width="{w:g}" height="{h}" rx="9" fill="{fill}" stroke="{stroke}" stroke-width="1.5"{dash}/>')
        c.text(x + 12, self.y + 22, name, 13, 600, C["ink"], MONO)
        from style import text_width
        nx = x + 12 + text_width(name, 13, 600, MONO) + 14
        c.text(nx, self.y + 22, note, 12.5, 400, C["grey_dark"] if planned else C["mute"])
        if text_width(note, 12.5) + nx - x > w - 8:
            raise ValueError(f"tree row '{name}' does not fit")
        if planned:
            c.text(x + w - 12, self.y + 22, "planned", 12, 700, C["grey_dark"], "Helvetica, Arial, sans-serif", "end")
        self.y += h + 6


def folders() -> Canvas:
    c = Canvas("Where everything is kept", "One data folder, ~/.margin. A prompt reads me/ and the one chat's folder, never another chat's. Solid rows exist today. Dashed rows are planned (memory v2) and are not built.")
    LW = 530
    left = _Tree(c, 40, 150, LW)
    left.row(0, "~/.margin/", "the data folder")
    left.row(1, "chats.db", "every chat, in SQLite")
    left.row(1, "prefs.json", "settings")
    left.row(1, "me/", "what the model knows about you")
    left.row(2, "ME.md", "index, made by code")
    left.row(2, "rules.md progress.md", "how to work with you")
    left.row(2, "notes.md", "read when it exists")
    left.row(2, "history/", "full copy of a file before it is cut")
    left.row(2, "notes.jsonl", "notes you approved", planned=True)
    left.row(2, "jobs/<job>/", "jobs that belong to no chat", planned=True)
    left.row(1, "workspaces/<folder>-<hash>/", "NOTES.md of a project")
    left.row(1, "outputs/<id>.txt", "long tool results, 30 days")
    left.row(1, "index/", "search files, can be rebuilt")
    left.row(2, "notebook.sqlite", "word search over pages")
    left.row(2, "episodes.sqlite", "word search over transcripts")
    left.row(1, "schedule/  logs/", "jobs and their runs; logs")
    ly = left.y
    right = _Tree(c, 600, 150, LW)
    right.row(0, "chats/<chat>/", "ONE FOLDER PER CHAT")
    right.row(1, "CHAT.md", "index, made by code")
    right.row(1, "rules.md progress.md", "how THIS chat behaves")
    right.row(1, "notes.md", "read when it exists")
    right.row(1, "notebook/", "every message")
    right.row(2, "log.jsonl pages/ index.md", "the record")
    right.row(1, "episodes/", "what a compaction folded")
    right.row(2, "episode-NN.transcript.md", "word for word")
    right.row(2, "episode-NN.summary.md", "the summary")
    right.row(2, "ledger-NN.jsonl .md", "tool calls")
    right.row(2, "outputs/  consolidated.md", "saved results; merge")
    right.row(1, "work/", "files the model makes")
    right.row(1, "node-NN.md  tree.json", "a tree of older summaries", planned=True)
    right.row(1, "jobs/<job>/", "scheduled jobs of this chat", planned=True)
    right.row(1, "runs/  work/.versions/", "run records; file versions", planned=True)
    y = max(ly, right.y) + 24
    c.legend(40, y, [("white", "built today"), ("grey", "planned, not built (dashed)")], "Key")
    c.note(40, y + 34, "Planned work: job folders are an open pull request at the time of writing (#102); the tree of summaries, the Memory page and live notes are not started. See docs/plans/memory-v2.md.", 1120, 14)
    return c


def notes_budget() -> Canvas:
    c = Canvas("How your notes reach the prompt", "The notes are plain files. They share one budget, 12% of the model's window, so they can never crowd out the chat. They are read when a chat opens, not on every message.")
    W = 250
    s = c.row(150, W, [40, 330, 620, 910], [("1  A chat opens", "The page asks the store: GET /api/memory?conv=<chat>.", "primary"), ("2  The store reads files", "me/ first, then this chat's folder. Order: rules.md, progress.md, notes.md. Nothing else.", "primary"), ("3  They share the budget", "Each folder cuts what does not fit (below).", "dark"), ("4  System message", "The text is held for that chat, so every request starts the same and the cache is kept.", "primary")])
    for a, b in zip(s, s[1:]):
        c.arrow(hl(a.r(), b.l()), "main")
    by = 150 + s[0].h + 56
    c.text(40, by, "The budget, for a 32k window", 22, 400, C["ink"], "Georgia, serif")
    bar_y, bar_w = by + 20, 1120
    c.parts.append(f'<rect x="40" y="{bar_y}" width="{bar_w}" height="44" rx="10" fill="#FFFFFF" stroke="{C["line"]}" stroke-width="1.5"/>')
    nw = bar_w * 0.12
    c.parts.append(f'<rect x="40" y="{bar_y}" width="{nw / 3:g}" height="44" rx="10" fill="{C["ink"]}"/>')
    c.parts.append(f'<rect x="{40 + nw / 3:g}" y="{bar_y}" width="{nw * 2 / 3:g}" height="44" rx="10" fill="{C["terra"]}"/>')
    c.text(40 + nw + 12, bar_y + 28, "the rest of the window: the chat, the frame, the tools and the answer", 14, 400, C["mute"])
    c.text(40, bar_y + 68, "whole window = 100%", 13, 400, C["mute"])
    r1, r2, r3 = c.row(bar_y + 90, 360, [40, 420, 800], [("me/: one third", "4% of the window, about 4,600 characters. Applies to every chat.", "dark"), ("This chat: two thirds", "8% of the window, about 9,200 characters. Only this chat.", "primary"), ("A file over its share", "Cut at the limit with a line telling the model to tidy it now. A full copy is saved in history/.", "white")])
    ry = r1.y + r1.h + 56
    c.text(40, ry, "Two other limits, and when the notes are read again", 22, 400, C["ink"], "Georgia, serif")
    q1, q2, q3 = c.row(ry + 20, 360, [40, 420, 800], [("Folder notes", "NOTES.md of the opened folder, up to 6000 characters. Shared by chats on that folder.", "white"), ("Pinned facts", "/pin: up to 30 facts, 500 characters each, 6000 in all.", "white"), ("Read again when", "A new chat opens, and at each compaction. Edit a file mid-chat and the model sees it then.", "grey")])
    c.legend(40, q1.y + q1.h + 40, [("dark", "me/"), ("primary", "this chat"), ("white", "a limit"), ("grey", "when it refreshes")], "Key")
    return c


def recall_path() -> Canvas:
    c = Canvas("How the model looks back", "When something is no longer in the window, the model searches the files that were saved. Each tool reads one place. A folder of another chat is never reached by the file tools.")
    top = c.box(330, 150, 540, None, "The model needs an old detail", "It is told where the originals are, and ledger lines carry an output_read id.", "dark", align="center", title_size=19)
    W = 262
    xs = [40, 322, 604, 886]
    ty = top.y + top.h + 70
    t = c.row(ty, W, xs, [("notebook_search, notebook_read", "Best 8 pages of this chat, ranked. Also returns matching episode transcripts. notebook_index lists every page; notebook_resume tells where we were.", "primary"), ("search_chats", "Finds the person's OTHER chats by words, date or id. User and assistant text only. The current chat is hidden.", "white"), ("read_file, grep_search", "Open the episode transcripts, summaries and ledger-NN.md for exact text.", "white"), ("output_read id=...", "A long tool result, whole. Falls back to the copy in the chat's episodes/outputs/.", "white")], title_size=16)
    for b in t:
        c.arrow(elbow(top.b(0.5), b.t(0.5), "vhv", mid=top.y + top.h + 35), "dark")
    wy = max(b.y + b.h for b in t) + 70
    w = c.row(wy, W, xs, [("chats/<chat>/notebook/", "log.jsonl, pages, index.md. The word search is index/notebook.sqlite, rebuilt from the log if it falls behind.", "white"), ("chats.db", "Chats of the person, searched with SQLite full-text search.", "white"), ("chats/<chat>/episodes/ and me/", "The only parts of ~/.margin the file tools may open: this chat's folder and me/.", "white"), ("~/.margin/outputs/", "Public results, 30 days or 500 MB. A private result is kept in store memory only (64 entries).", "white")], title_size=16)
    for a, b in zip(t, w):
        c.arrow([a.b(0.5), b.t(0.5)], "main")
    ny = max(b.y + b.h for b in w) + 40
    n = c.box(40, ny, 1108, None, "Never read by these tools", "Another chat's notebook and episodes, and the output of private tools (accounts, the signed-in browser, outside servers). A private tool's output is replaced by a mark before anything is saved.", "dark")
    c.shape(40 + 1108 - 26, ny + 26, "stop")
    c.legend(40, ny + n.h + 40, [("shape:stop", "refused or never saved"), ("arrow:dark", "the model chooses"), ("arrow:main", "reads")], "Key")
    return c


MEMORY: dict[str, Callable[[], Canvas]] = {
    "mem-01-layers": memory_layers,
    "mem-02-compaction-steps": compaction_steps,
    "mem-03-frame-after-compaction": frame_after,
    "mem-04-folders": folders,
    "mem-05-notes-budget": notes_budget,
    "mem-06-recall-path": recall_path,
}
