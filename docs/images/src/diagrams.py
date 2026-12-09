#!/usr/bin/env python3
"""Draws the diagrams of docs/ARCHITECTURE.md and the other docs as SVG, and the PNGs next to them.

    python3 docs/images/src/diagrams.py            write every SVG to docs/images/
    python3 docs/images/src/diagrams.py --check    fail if a committed SVG differs from what this script draws (used by the test)
    python3 docs/images/src/diagrams.py --png      also render a PNG per SVG with rsvg-convert (2400 px wide)

Every box and arrow was checked against the code and docs named in ARCHITECTURE.md under each picture. To change a
picture, edit its function here and run the script: never edit an .svg by hand. The shared look is in style.py.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from style import C, Box, Canvas, elbow, hl  # noqa: E402
from diagrams_guides import GUIDES  # noqa: E402
from diagrams_memory import MEMORY  # noqa: E402
from diagrams_runtime import RUNTIME  # noqa: E402

OUT = Path(__file__).resolve().parent.parent


def system_map() -> Canvas:
    c = Canvas("System map: who owns what", "Everything runs on this Mac. Three programs do the main work: the window, the chat store and the model server. Docker parts start only when something needs them.")
    top = 150
    X1, X2, X3, GW = 40, 430, 820, 335

    def stack(x: float, specs: list[tuple[str, str, str]]) -> list:
        y = top + 66
        out = []
        for title, body, style in specs:
            b = c.box(x + 20, y, GW - 40, None, title, body, style)
            out.append(b)
            y = b.y + b.h + 14
        return out

    a = stack(X1, [("Chat page", "Opened from :8123. The page builds each request, runs the agent loop and asks you before a tool runs.", "primary"),
                   ("Signed-in browser", "A window with its own cookies. Its traffic goes through a local egress proxy.", "white"),
                   ("Approval key", "An Ed25519 key kept inside the app. Signs scheduled jobs. The app also shows macOS notifications.", "white"),
                   ("Computer control", "Off by default. A small helper app that needs your macOS permission.", "grey")])
    b = stack(X2, [("Your data", "chats.db (SQLite), prefs.json, and one folder per chat with its notebook, episodes and notes, all in ~/.margin.", "primary"),
                   ("Scheduler", "Looks for due jobs every 15 seconds. Keeps jobs, runs and Updates.", "white"),
                   ("Connectors and permissions", "Google accounts and MCP servers. Per-tool settings in connector-permissions.json.", "white"),
                   ("Guards", "Folder guard, approval signature check, model health.", "dark")])
    m = stack(X3, [("Chat model", "Answers, calls tools, and also serves the chat page from its dist folder.", "primary"),
                   ("Model tools", "read_file, grep_search, write_file, exec_shell_command and more. They run inside this process, on this Mac.", "white"),
                   ("Summary model", "A small Gemma. The store starts it only when a summary is needed and stops it after 120 s idle.", "grey")])
    gh = max(x[-1].y + x[-1].h for x in (a, b, m)) + 20 - top
    g1 = c.group(X1, top, GW, gh, "Margin window", "Electron app, desktop/main.js")
    g2 = c.group(X2, top, GW, gh, "Chat store  :8124", "Python, standard library only")
    g3 = c.group(X3, top, 340, gh, "Model server  :8123", "llama-server, started by run.sh")

    c.arrow(elbow(a[0].r(0.5), (b[0].x, a[0].y + a[0].h / 2), "hv"), "dark")
    c.tag(412, a[0].y + a[0].h / 2 - 22, "HTTP", "plain")
    c.arrow([(g1.x + 140, top), (g1.x + 140, 132), (g3.x + 170, 132), (g3.x + 170, top)], "main")
    c.tag(600, 132, "chat requests, streamed (/v1)", "main")
    c.arrow([(X2 + GW, m[2].y + m[2].h / 2), (m[2].x, m[2].y + m[2].h / 2)], "grey")
    c.tag(792, m[2].y + m[2].h / 2 - 20, "starts it", "plain")

    dy = top + gh + 44
    d = []
    y0 = dy + 66
    d1 = c.box(450, y0, 216, None, "Sandbox machine", "Linux container with no route out. One shared folder, ~/.margin/sandbox/work.", "white")
    c.box(682, y0, 216, d1.h, "Egress proxy", "The only way out. Refuses private addresses.", "dark")
    c.box(914, y0, 216, d1.h, "Hidden browser", "Chromium in a container, same network and proxy.", "white")
    r2 = y0 + d1.h + 14
    s1 = c.box(450, r2, 216, None, "Web search  :8888", "SearXNG. Started from the Systems page.", "grey")
    s2 = c.box(682, r2, 216, s1.h, "Trace viewer :6026", "Phoenix. Metadata only, no chat text.", "grey")
    dh = r2 + s1.h + 20 - dy
    g4 = c.group(430, dy, 730, dh, "Docker (OrbStack)", "Started only when a task needs it")
    c.arrow([(g2.x + 167, top + gh), (g2.x + 167, dy)], "grey")
    c.tag(g2.x + 167, top + gh + 22, "docker exec", "plain")

    w1 = c.box(60, y0, 295, None, "Background watcher", "Optional login item (app.margin.store). Starts the store at login and again after a crash.", "white")
    w2 = c.box(60, w1.y + w1.h + 14, 295, None, "Keychain", "Google tokens (service margin-google) and the key that protects the approval key.", "white")
    g5 = c.group(40, dy, GW, max(dh, w2.y + w2.h + 20 - dy), "macOS", "Things the system owns")
    c.arrow([(375, w1.y + w1.h / 2), (402, w1.y + w1.h / 2), (402, top + gh - 30), (430, top + gh - 30)], "grey", dashed=True)
    c.tag(402, w1.y - 4, "restarts", "plain")

    c.legend(40, dy + max(dh, g5.h) + 40, [("primary", "main path"), ("white", "part"), ("dark", "guard / gate"), ("grey", "optional or on demand"), ("arrow:dark", "request"), ("arrow:grey", "uses")], "Key")
    return c


def message_journey() -> Canvas:
    c = Canvas("One message's journey", "From pressing Send to the saved answer. The terracotta boxes are the main path. The dark boxes are decisions. A tool call goes round a small loop and comes back to the model.")
    SX, SW, RX, RW = 40, 480, 620, 540
    s1 = c.box(SX, 150, SW, None, "1  You send", "You type in the composer and press Send.", "primary")
    s2 = c.box(SX, s1.y + s1.h + 50, SW, None, "Is the chat over 70% of the model's window?", "The page estimates the size before every send.", "dark", title_size=18)
    cp = c.box(RX, s2.y, RW, None, "Compact first", "Old messages become a summary so the chat fits again (diagram 4).", "grey")
    s3 = c.box(SX, s2.y + s2.h + 56, SW, None, "2  Build the request", "System message (principles, learning notes, folder notes, pinned facts), the frozen tool list, then the messages since the last compaction.", "primary")
    s4 = c.box(SX, s3.y + s3.h + 50, SW, None, "3  The model answers", "llama-server on :8123 streams the reply as it is written.", "primary")
    s5 = c.box(SX, s4.y + s4.h + 50, SW, None, "Did the model ask for a tool?", "The agent loop reads the reply.", "dark", title_size=18)
    s6 = c.box(SX, s5.y + s5.h + 50, SW, None, "4  The answer is shown and saved", "The messages go to the chat store (chats.db). The notebook is updated after each answer.", "primary")
    t7 = c.box(RX, s4.y, RW, None, "Run the tool, add its result", "It runs where that tool lives: the model server, the store, the sandbox, a browser, Google or an MCP server. The result becomes a tool message in the chat.", "white")
    t6 = c.box(RX, s5.y, RW, None, "Check, then ask you if needed", "Private files, the opened folder, connector settings, then your approval (diagram 3). A rejected call is reported to the model and does not run.", "tint")
    c.box(RX, s6.y, RW, None, "Two guards on the loop", "A model that repeats the same call is stopped. At the turn limit the chat asks whether to continue.", "grey")

    c.arrow([s1.b(), s2.t()], "main")
    c.arrow(hl(s2.r(), cp.l()), "dark"); c.tag(570, s2.y + s2.h / 2 - 20, "Yes", "dark")
    c.arrow([s2.b(0.25), s3.t(0.25)], "main"); c.tag(s2.x + SW * 0.25, (s2.y + s2.h + s3.y) / 2, "No", "dark")
    c.arrow([cp.b(0.5), (cp.x + RW / 2, s3.y + s3.h / 2), s3.r()], "main")
    c.arrow([s3.b(), s4.t()], "main")
    c.arrow([s4.b(), s5.t()], "main")
    c.arrow(hl(s5.r(), t6.l()), "dark"); c.tag(570, s5.y + s5.h / 2 - 20, "Yes", "dark")
    c.arrow([s5.b(), s6.t()], "main"); c.tag(s5.x + SW / 2, (s5.y + s5.h + s6.y) / 2, "No", "dark")
    c.arrow([t6.t(), t7.b()], "dark")
    c.arrow(hl(t7.l(), s4.r()), "dark")
    c.tag(570, s4.y + s4.h / 2 - 20, "next turn", "plain")
    return c


def approval_tree() -> Canvas:
    c = Canvas("Tool approval: who decides before a tool runs", "Every tool call goes through the same gates, in this order. The first gate that answers wins. Colour and shape both say what happens: a check runs it, a question mark asks you, a cross refuses it.")
    QX, QW, OX, OW = 40, 520, 640, 520

    def gate(y: float, title: str, body: str) -> Box:
        return c.box(QX, y, QW, None, title, body, "dark", title_size=18)

    def out(y: float, h: float, shape: str, title: str, body: str, style: str) -> Box:
        b = c.box(OX, y, OW, h, title, body, style, title_size=18)
        c.shape(OX + OW - 26, y + 26, shape)
        return b

    q1 = gate(150, "Does it touch the store's private files?", "~/.margin and the database, in any chat. Checked where the path really leads.")
    o1 = out(q1.y, q1.h, "stop", "Refused", "No card, and no setting can allow it.", "white")
    q2 = gate(q1.y + q1.h + 56, "Is it the same call, again and again?", "The loop guard watches repeats.")
    o2 = out(q2.y, q2.h, "stop", "Not run", "The model is told it is repeating itself.", "white")
    q3 = gate(q2.y + q2.h + 56, "Does it reach outside the opened folder?", "Judged by the store: .., ~, links and capital letters are followed.")
    o3 = out(q3.y, q3.h + 20, "ask", "A card asks you", "Allow once, Always allow this folder, or Reject. At the level Everything it runs without the card and the log records it.", "tint")
    q4 = gate(q3.y + q3.h + 56, "What kind of tool is it?", "Each kind has its own setting. When a card is needed, it is always the same card.")
    for q, o in ((q1, o1), (q2, o2), (q3, o3)):
        c.arrow([q.r(), (o.x, q.y + q.h / 2)], "dark")
        c.tag(600, q.y + q.h / 2 - 20, "Yes", "dark")
    for a, b in ((q1, q2), (q2, q3), (q3, q4)):
        c.arrow([a.b(0.2), b.t(0.2)], "main")
        c.tag(a.x + QW * 0.2, (a.y + a.h + b.y) / 2, "No", "dark")

    ly = q4.y + q4.h + 60
    LW = 360
    xs = [40, 420, 800]
    la, lb, lc = c.row(ly, LW, xs, [("Margin's own and model-server tools", "Setting: Approve tool calls.\nAsk: a card before each tool, until you choose Always allow.\nInside the opened folder: runs, but leaving the folder asks.\nEverything (the default): no card.", "white"), ("Connector tools (Google, MCP)", "Setting per tool, read fresh from the store at the call.\nBlocked: refused, no card.\nNeeds approval: a card every time.\nAlways allow: runs.", "white"), ("Signed-in browser", "Two levels, Reading and Acting, each Blocked, Needs approval or Always allow. Both start at Needs approval.\nbrowser_eval (run code) always asks, with no Always button.", "white")])
    for lane, f in ((la, 0.5), (lb, 0.5), (lc, 0.5)):
        c.arrow([(lane.x + LW / 2, ly - 14), lane.t()], "grey", head=False)
    c.arrow([(la.x + LW / 2, ly - 14), (lc.x + LW / 2, ly - 14)], "grey", head=False)
    c.arrow([q4.b(0.5), (q4.x + QW / 2, ly - 14)], "main")

    ey = ly + la.h + 56
    bus = ey - 28
    for lane in (la, lb, lc):
        c.arrow([lane.b(), (lane.x + LW / 2, bus)], "grey", head=False)
    c.arrow([(la.x + LW / 2, bus), (lc.x + LW / 2, bus)], "grey", head=False)
    e1 = c.box(40, ey, 360, 96, "Allow once", "This call runs. Nothing is saved.", "white")
    c.shape(40 + 360 - 26, ey + 26, "check")
    e2 = c.box(420, ey, 360, 96, "Always allow", "The setting is saved, and says what it covers. Then the call runs.", "white")
    c.shape(420 + 360 - 26, ey + 26, "check")
    e3 = c.box(800, ey, 360, 96, "Reject", "The model is told. For the signed-in browser it is not used again in this run.", "white")
    c.shape(800 + 360 - 26, ey + 26, "stop")
    for e in (e1, e2, e3):
        c.arrow([(e.x + 180, bus), e.t(0.5)], "grey")
    c.tag(600, bus, "when a card is shown", "plain")
    c.legend(40, ey + 96 + 40, [("shape:check", "runs"), ("shape:ask", "asks you"), ("shape:stop", "refused"), ("arrow:dark", "yes"), ("arrow:main", "no, keep going")], "Key")
    return c


def memory_small() -> Canvas:
    c = Canvas("Memory and compaction, the short version", "A long chat is shrunk before it fills the model's window. Nothing is thrown away: the words are kept in files the model can search later. The full map, with code lines, is in ARCHITECTURE-MEMORY.md.")
    W = 520
    s1 = c.box(40, 150, W, None, "Before each send", "The page estimates the chat's size.", "primary")
    s2 = c.box(40, s1.y + s1.h + 46, W, None, "Over 70% of the window?", "", "dark", title_size=18)
    no = c.box(640, s2.y - 6, 520, None, "Send as it is", "The notebook still records the chat after each answer.", "grey")
    s3 = c.box(40, s2.y + s2.h + 56, W, None, "1  Cut", "Keep the last 5 steps, up to 3000 tokens, exactly as written. Everything older is folded.", "white")
    s4 = c.box(40, s3.y + s3.h + 46, W, None, "2  Summary writer", "By default a small model on this Mac. It sees only what was said, never tool results. Claude or Codex can be chosen, and then the text leaves this Mac.", "primary")
    c.shape(40 + W - 26, s4.y + 26, "triangle") if False else None
    c.arrow([s1.b(), s2.t()], "main")
    c.arrow([s2.r(), (640, s2.y + s2.h / 2)], "dark"); c.tag(600, s2.y + s2.h / 2 - 20, "No", "dark")
    c.arrow([s2.b(), s3.t()], "main"); c.tag(s2.x + W / 2, (s2.y + s2.h + s3.y) / 2, "Yes", "dark")
    c.arrow([s3.b(), s4.t()], "main")

    oy = s4.y + s4.h + 70
    ow = 360
    o1, o2, o3 = c.row(oy, ow, [40, 420, 800], [("Summary notes", "Stored on the compaction node in the chat (chats.db).", "white"), ("Episode files", "The folded words, word for word, plus the summary, in the chat's episodes folder.", "white"), ("Actions ledger", "One line per tool call, built by code with no model, so nothing is embellished.", "white")])
    c.arrow([s4.b(0.5), (s4.x + W / 2, oy - 28)], "main", head=False)
    c.arrow([(o1.x + ow / 2, oy - 28), (o3.x + ow / 2, oy - 28)], "main", head=False)
    for o in (o1, o2, o3):
        c.arrow([(o.x + ow / 2, oy - 28), o.t()], "main")
    ny = oy + o1.h + 56
    nx = c.box(40, ny, 1120, None, "The next request", "System message and tool list stay the same, so the model server's cache is kept. Then: the summary, the newest ledger lines, a hint saying where the originals are, the kept steps and your new message.", "dark")
    for o in (o1, o2, o3):
        c.arrow([o.b(), (o.x + ow / 2, ny)], "dark")
    ly = ny + nx.h + 56
    c.box(40, ly, 540, None, "Looking back later", "The model can search: notebook_search (it also finds this chat's episodes) and notebook_read, search_chats (other chats), read_file on the episodes folder, and output_read for long tool results.", "white")
    c.box(620, ly, 540, None, "Where the pieces live", "~/.margin/chats/<chat>/ holds notebook/, episodes/ and notes. ~/.margin/me/ holds what the model knows about you. See also the memory-v2 picture (target design).", "grey")
    return c


def scheduled_jobs() -> Canvas:
    c = Canvas("Scheduled jobs: from idea to run", "A job is a prompt plus a schedule. It never runs until you approve its exact text. Then the store runs it on time, even when the window is closed, as long as the store is running.")
    W = 330
    s1, s2, d1 = c.row(150, W, [40, 435, 830], [("1  Create", "You ask in a chat. The model makes a job and remembers which chat made it (a label and a link only).", "primary"), ("2  Approve", "A native dialog shows the whole text. The app signs it (Ed25519). The store keeps only the public key.", "primary"), ("Approved, and the text unchanged?", "", "dark")])
    c.arrow(hl(s1.r(), s2.l()), "main"); c.arrow(hl(s2.r(), d1.l()), "main")
    y2 = 150 + s1.h + 70
    s4, s3, wait = c.row(y2, W, [40, 435, 830], [("4  You come first", "One run per job at a time. Before each step the run waits until the model is free of your chat.", "white"), ("3  The scheduler ticks", "Every 15 seconds the store looks for a job whose time has come.", "primary"), ("It does not run", "Changing the name, prompt, schedule or access voids the approval.", "grey")])
    c.arrow(elbow(d1.b(0.75), wait.t(0.75), "vhv"), "dark"); c.tag(d1.x + W * 0.75, 150 + s1.h + 35, "Not yet", "grey")
    c.arrow(elbow(d1.b(0.2), s3.t(0.5), "vhv"), "main"); c.tag(d1.x + W * 0.2, 150 + s1.h + 35, "Ready", "main")
    c.arrow(hl(s3.l(), s4.r()), "main")
    ry = max(wait.y + wait.h, s3.y + s3.h, s4.y + s4.h) + 70
    r1 = c.box(40, ry, 540, None, "5  The run", "The model works with only the tools in the job's access list: at most 25 steps and 20 minutes. Web text is data, never orders.", "primary")
    c.arrow([s4.b(0.5), (s4.x + W / 2, ry - 35), (r1.x + 270, ry - 35), r1.t()], "main") if False else c.arrow([s4.b(0.5), (s4.x + W / 2, r1.y)], "main")
    oy = ry + r1.h + 60
    ow = 360
    o1, o2, o3 = c.row(oy, ow, [40, 420, 800], [("Updates", "A report, or notify_me during the run. Shows as a pill, a notification and a Dock number.", "white"), ("Home to-do", "hand_over adds a task for you: needs input, or ready for review.", "white"), ("Run chat", "The run's record opened as a chat. Reply to continue it. It links back to the chat that made the job.", "tint")])
    c.arrow([r1.b(0.5), (r1.x + 270, oy - 28)], "main")
    c.arrow([(o1.x + ow / 2, oy - 28), (o3.x + ow / 2, oy - 28)], "main", head=False)
    for o in (o1, o2, o3):
        c.arrow([(o.x + ow / 2, oy - 28), o.t()], "main")
    gy = oy + o1.h + 50
    c.text(40, gy, "When something goes wrong", 22, 400, C["ink"], "Georgia, serif")
    g1, _g2, _g3 = c.row(gy + 20, ow, [40, 420, 800], [("Missed", "Store off or Mac asleep. Under an hour late: it runs once. Later: recorded as missed.", "grey"), ("Interrupted", "The store died mid-run. The run is marked interrupted at the next start, and the job carries on.", "grey"), ("Paused", "Three failures in a row pause the job. Only you can resume it.", "grey")])
    c.note(40, gy + 20 + g1.h + 26, "Catch me up on Home is an ordinary built-in job, so it follows the same path (it needs your approval too).", 1100, 14)
    return c


def connectors_perms() -> Canvas:
    c = Canvas("Connectors and permissions", "A connector is something the model calls as tools: a Google service or an MCP server. Each tool has one setting, and a setting can only take a tool away or ask first. It never gives a tool the job was not approved for.")
    W = 350
    l1 = c.box(40, 150, W, None, "Services (the Connectors page)", "One row per service: Google (with its accounts on its own page) and each MCP server you added.", "primary")
    l2 = c.box(40, l1.y + l1.h + 20, W, None, "Not connectors", "Sites you signed in to in the Browser tab are cookies, not tools. They have their own page.", "grey")
    m1 = c.box(425, 150, W, None, "One health check, six words", "Asked when the page opens and every 5 minutes while it is open. Words and shapes always together.", "white")
    sy = m1.y + m1.h + 16
    states = [("dot", "Connected"), ("square", "Failed"), ("triangle", "Sign-in expired"), ("triangle", "Server not responding"), ("ring", "Stopped on purpose")]
    for i, (sh, label) in enumerate(states):
        c.shape(445, sy + 14 + i * 34, sh)
        c.text(470, sy + 19 + i * 34, label, 15, 400, C["text"])
    c.shape(445, sy + 14 + 5 * 34, "ringdot")
    c.text(470, sy + 19 + 5 * 34, "Needs setup", 15, 400, C["text"])
    c.arrow([l1.r(), (425, l1.y + l1.h / 2)], "main")
    r1 = c.box(810, 150, 350, None, "Per-tool setting", "Kept by the store in connector-permissions.json. A damaged file blocks every tool until you start again.", "white")
    ry = r1.y + r1.h + 16
    sets = [("stop", "Blocked", "Removed from every tool list, and refused at the call."), ("ask", "Needs approval", "A card each time. Reads can default to allowed."), ("check", "Always allow", "Runs without a card, unless the job lacks it.")]
    y = ry
    for shape, title, body in sets:
        b = c.box(810, y, 350, None, title, body, "white", title_size=17)
        c.shape(810 + 350 - 26, y + 24, shape)
        y = b.y + b.h + 12
    c.arrow(hl(m1.r(), (810, m1.y + m1.h / 2)), "main")
    by = max(y, sy + 6 * 34 + 10, l2.y + l2.h) + 60
    g1, g2 = c.row(by, 480, [40, 680], [("The job's signed Access list", "What this job MAY use. You approved it in the native dialog. Nothing else is available to it.", "white"), ("The per-tool setting", "Not Blocked. It is a ceiling that is read again at every call, never part of what you signed.", "white")])
    ok = c.box(330, by + g1.h + 70, 540, None, "A tool is usable only when both agree", "Always allow never adds a tool to a job. Blocked takes it away even when the job holds it.", "dark", align="center")
    c.arrow([g1.b(0.5), (g1.x + 240, ok.y - 28), (ok.x + 270, ok.y - 28), ok.t()], "dark")
    c.arrow([g2.b(0.5), (g2.x + 240, ok.y - 28), (ok.x + 270, ok.y - 28), ok.t()], "dark", head=False)
    c.tag(600, ok.y - 28, "both", "dark")
    c.note(40, ok.y + ok.h + 30, "Tokens are never in these files: Google sign-in tokens stay in the macOS Keychain.", 1100, 14)
    return c


def leaves_the_mac() -> Canvas:
    c = Canvas("What stays on this Mac, and what can leave", "By default your chats and the model stay here. Each red triangle is something that can send words or requests out. Next to it is what turns it on.")
    LW = 530
    left, right = [], []
    gy = 150
    items_l = [("Chat model and chat store", "Your messages, chats.db, notebooks and settings. Nothing is sent away."),
               ("Small summary model", "The default writer of compaction summaries. Loaded on this Mac."),
               ("Sandbox and hidden browser", "Containers with no route to your Mac. They reach only public sites, through the proxy."),
               ("Keys and tokens", "The approval key and Google tokens stay in the macOS Keychain."),
               ("Trace viewer", "Phoenix on 127.0.0.1. Metadata only, never chat text.")]
    y = gy + 66
    for t, b in items_l:
        bx = c.box(60, y, LW - 40, None, t, b, "white", title_size=18)
        c.shape(60 + LW - 40 - 26, y + 26, "check")
        y = bx.y + bx.h + 12
    lh = y + 8 - gy
    items_r = [("Claude or Codex as summary writer", "The conversation's words (not tool results). Off until you choose it and tick allow external."),
               ("Claude merge of episodes", "Episode files, up to 300,000 characters, through claude -p. Only when its setting is on."),
               ("Web pages and web search", "The address or search words, to public sites only. When the model uses a web tool."),
               ("Browsers and sandbox traffic", "Whatever the model sends to public sites it visits, over ports 80 and 443."),
               ("Signed-in browser", "Pages load as you, and clicks and typing reach those sites. Each use asks first by default."),
               ("Google accounts", "Read-only calls to Google for the accounts you connected."),
               ("MCP servers you added", "Tool arguments go to each server's address, which may be on this Mac or not.")]
    y2 = gy + 66
    for t, b in items_r:
        bx = c.box(640 + 20, y2, LW - 40, None, t, b, "red", title_size=18)
        c.shape(660 + LW - 40 - 26, y2 + 26, "triangle")
        y2 = bx.y + bx.h + 12
    rh = y2 + 8 - gy
    h = max(lh, rh)
    c.group(40, gy, LW, h, "Stays on this Mac", "The default")
    c.group(640, gy, LW, h, "Can leave this Mac", "Only when it is used or switched on")
    c.legend(40, gy + h + 36, [("shape:check", "stays here"), ("shape:triangle", "can leave this Mac")], "Key")
    return c


def processes_restarts() -> Canvas:
    c = Canvas("Processes and restarts", "The chat store is its own program. It can outlive the window, and that is on purpose. This picture shows what Cmd+Q stops, how Margin knows the model is really working, and how the store comes back.")
    q = c.box(40, 150, 520, None, "You press Cmd+Q", "Did this app start run.sh itself?", "dark", title_size=20)
    y1 = c.box(40, q.y + q.h + 70, 520, None, "Yes: the whole group stops", "run.sh, the model server and the store are stopped together. Parts you started from the Systems page go too.", "primary")
    n1 = c.box(640, q.y + q.h + 70, 520, y1.h, "No: nothing is stopped", "You started run.sh, or the watcher started the store. The app only disconnects and they keep running.", "white")
    c.arrow([q.b(0.25), y1.t(0.25)], "main"); c.tag(q.x + 130, (q.y + q.h + y1.y) / 2, "Yes", "dark")
    c.arrow([q.r(), (n1.x + 260, q.y + q.h / 2), n1.t(0.5)], "dark"); c.tag(600, q.y + q.h / 2 - 20, "No", "dark")
    hy = y1.y + y1.h + 70
    c.text(40, hy, "How Margin knows the model works", 24, 400, C["ink"], "Georgia, serif")
    c.note(40, hy + 24, "Systems asks the store (/api/model/health). An open port is not enough: a model can be alive and fail every request.", 1100, 14)
    rows = [("dot", "ok", "It answers."), ("pending", "loading", "The process is up and still loading the model (shown as a pulsing grey dot in the app)."),
            ("reddot", "failing", "Alive, but a real request fails. Shown as Running but failing, with a Restart button."), ("reddot", "down", "Nothing answers on the port.")]
    yy = hy + 56
    for sh, name, desc in rows:
        c.parts.append(f'<rect x="40" y="{yy}" width="1120" height="52" rx="12" fill="#FFFFFF" stroke="{C["line"]}" stroke-width="1.5"/>')
        c.shape(70, yy + 26, sh)
        c.text(100, yy + 32, name, 17, 400, C["ink"], "Georgia, serif")
        c.text(210, yy + 31, desc, 14, 400, C["mute"])
        yy += 62
    by = yy + 40
    c.text(40, by, "How the store comes back", 24, 400, C["ink"], "Georgia, serif")
    W = 360
    b1, b2, b3 = c.row(by + 24, W, [40, 420, 800], [("After an update", "The store reports a build id. The app compares it with the source it ships and asks once: Restart it? Only your click restarts it.", "white"), ("After a crash", "If the optional watcher is on, macOS launchd starts the store again within about 10 seconds. A lock allows only one store.", "white"), ("On every start", "Runs that were mid-way are marked interrupted, then missed runs are caught up, and you get an Update.", "primary")])
    c.note(40, b1.y + b1.h + 28, "Restarting from Systems first checks that the program on :8124 really is the chat store, so it never stops something else.", 1100, 14)
    return c


def code_vs_judgment() -> Canvas:
    c = Canvas("Fixed code and the model's judgment", "The model proposes. Fixed code decides what is allowed, what is recorded and when things happen. Left: same answer every time. Right: the model chooses.")
    bar_y = 150
    c.parts.append(f'<defs><linearGradient id="spec" x1="0" x2="1"><stop offset="0" stop-color="{C["ink"]}"/><stop offset="1" stop-color="{C["terra"]}"/></linearGradient></defs>')
    c.parts.append(f'<rect x="40" y="{bar_y}" width="1120" height="14" rx="7" fill="url(#spec)"/>')
    c.text(40, bar_y + 40, "Deterministic", 22, 400, C["ink"], "Georgia, serif")
    c.text(1160, bar_y + 40, "High judgment", 22, 400, C["terra_dark"], "Georgia, serif", "end")
    W = 530
    L = [("Folder guard", "Where a path really leads, and whether it leaves the folder. folderguard.py"),
         ("Approval signature", "A job runs only if its exact text matches the signature. approval.py"),
         ("Connector permissions", "Blocked, Needs approval, Always allow, read at each call. permissions.py"),
         ("Actions ledger", "One entry per tool call, built from the messages. ledger.py"),
         ("Schedule and limits", "Cron times, the 15 second tick, 25 steps, 20 minutes. schedule.py, agent_run.py"),
         ("When to compact", "An estimate against 70% of the window. compaction.ts"),
         ("Privacy marks", "Private tool output never reaches notebooks or episodes. privacy.py")]
    R = [("What to answer", "The words of the reply."),
         ("Which tool, with which arguments", "The model asks. Code checks the call first."),
         ("What goes in a summary", "The summary writer decides what matters."),
         ("When to tell you", "notify_me and hand_over in a scheduled run."),
         ("What Catch me up adds", "Topics and to-dos on Home."),
         ("Learning notes", "What to write down about how you work."),
         ("How to read a page or a mail", "Text from strangers is data. The model decides what it means.")]
    y = bar_y + 76
    for t, b in L:
        bx = c.box(40, y, W, None, t, b, "dark", title_size=18)
        y = bx.y + bx.h + 12
    yl = y
    y = bar_y + 76
    for t, b in R:
        bx = c.box(630, y, W, None, t, b, "primary", title_size=18)
        y = bx.y + bx.h + 12
    c.arrow([(630, bar_y + 76 + 30), (570, bar_y + 76 + 30)], "dark") if False else None
    cy = max(y, yl) + 30
    p = c.box(40, cy, 400, None, "The model proposes", "A tool call, a summary, a notification.", "primary", align="center")
    d = c.box(760, cy, 400, p.h, "Code decides", "Allowed or not, recorded, on time.", "dark", align="center")
    c.arrow(hl(p.r(), d.l()), "dark")
    c.tag(600, cy + p.h / 2 - 20, "checked by", "plain")
    return c


DIAGRAMS: dict[str, Callable[[], Canvas]] = {
    "arch-01-system-map": system_map,
    "arch-02-message-journey": message_journey,
    "arch-03-tool-approval": approval_tree,
    "arch-04-memory-compaction": memory_small,
    "arch-05-scheduled-jobs": scheduled_jobs,
    "arch-06-connectors-permissions": connectors_perms,
    "arch-07-stays-or-leaves": leaves_the_mac,
    "arch-08-processes-restarts": processes_restarts,
    "arch-09-code-vs-judgment": code_vs_judgment,
    **MEMORY,
    **RUNTIME,
    **GUIDES,
}


def render() -> dict[Path, str]:
    return {OUT / f"{name}.svg": fn().svg() for name, fn in DIAGRAMS.items()}


def main(argv: list[str]) -> int:
    files = render()
    if "--check" in argv:
        stale = [p.name for p, svg in files.items() if not p.exists() or p.read_text(encoding="utf-8") != svg]
        if stale:
            print("out of date (run python3 docs/images/src/diagrams.py): " + ", ".join(stale))
            return 1
        print(f"{len(files)} diagrams match their SVG files")
        return 0
    for path, svg in files.items():
        path.write_text(svg, encoding="utf-8")
        print("wrote", path.relative_to(OUT.parent.parent))
    if "--png" in argv:
        tool = shutil.which("rsvg-convert")
        if not tool:
            print("rsvg-convert not found (brew install librsvg)")
            return 1
        for path in files:
            subprocess.run([tool, "-w", "2400", str(path), "-o", str(path.with_suffix(".png"))], check=True)
            print("wrote", path.with_suffix(".png").name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
