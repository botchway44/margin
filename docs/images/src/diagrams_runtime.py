"""Diagrams for the feature docs that explain a running part: browsers, computer control, the watcher, notifications, the
desktop folder, Home and the notebook. Same look as diagrams.py (helpers in style.py); registered there.

Every box was checked against the code or doc named under the picture in the doc that shows it.
"""

from __future__ import annotations

from collections.abc import Callable

from style import C, Box, Canvas, elbow, hl

Gate = tuple[str, str, str, str, str, str]  # gate title, gate body, outcome shape, outcome title, outcome body, outcome style


def gate_chain(c: Canvas, y: float, gates: list[Gate], final: tuple[str, str, str]) -> Box:
    """The shape of arch-03: gates down the left (dark), what a "Yes" does on the right, a "No" goes on down. Returns the final box."""
    QX, QW, OX, OW = 40, 520, 640, 520
    prev: Box | None = None
    for title, body, shape, otitle, obody, ostyle in gates:
        h = max(c.measure(QW, title, body, title_size=18), c.measure(OW, otitle, obody, title_size=18))
        q = c.box(QX, y, QW, h, title, body, "dark", title_size=18)
        o = c.box(OX, y, OW, h, otitle, obody, ostyle, title_size=18)
        c.shape(OX + OW - 26, y + 26, shape)
        c.arrow([q.r(), (OX, q.y + q.h / 2)], "dark")
        c.tag(600, q.y + q.h / 2 - 20, "Yes", "dark")
        if prev is not None:
            c.arrow([prev.b(0.2), q.t(0.2)], "main")
            c.tag(prev.x + QW * 0.2, (prev.y + prev.h + q.y) / 2, "No", "dark")
        prev = q
        y = q.y + q.h + 56
    assert prev is not None
    t, b, st = final
    end = c.box(QX, y, QW, None, t, b, st, title_size=18)
    c.shape(QX + QW - 26, y + 26, "check")
    c.arrow([prev.b(0.2), end.t(0.2)], "main")
    c.tag(prev.x + QW * 0.2, (prev.y + prev.h + end.y) / 2, "No", "dark")
    return end


def two_browsers() -> Canvas:
    c = Canvas("The two browsers and the one way out", "The model picks a browser with where=. Both can only reach public websites, through the egress proxy. They differ in who can see them and whose cookies they use.")
    top = c.box(330, 150, 540, None, "The model calls browser_open", "where=\"background\" is the default. where=\"app\" is for things you should see or join.", "dark", align="center", title_size=19)
    LX, RX, W = 40, 640, 520
    gy = top.y + top.h + 60
    l1 = c.box(LX + 20, gy + 66, W - 40, None, "The chat store", "POST /api/browser/run, then docker exec into the container. The container has no published ports, on purpose.", "white", title_size=18)
    l2 = c.box(LX + 20, l1.y + l1.h + 40, W - 40, None, "Hidden browser", "Chromium in a container next to the sandbox. Stays open between calls, so tabs and logins survive. Stopped after 30 idle minutes.", "primary", title_size=18)
    r1 = c.box(RX + 20, gy + 66, W - 40, None, "The desktop app", "The page calls the app (desktop:browser). The app drives its own window.", "white", title_size=18)
    r2 = c.box(RX + 20, r1.y + r1.h + 40, W - 40, None, "Visible browser", "A native window with its own cookie jar (never yours) and no permissions. No downloads, at most 12 tabs, 60 seconds an action. Take over hands it to you.", "primary", title_size=18)
    gh = max(l2.y + l2.h, r2.y + r2.h) + 20 - gy
    c.group(LX, gy, W, gh, "Hidden: nobody needs to watch", "Reading pages, forms, scraping")
    c.group(RX, gy, W, gh, "Visible: you can see it and join in", "Logging in, a CAPTCHA, payment")
    c.arrow([top.b(0.25), (top.x + top.w * 0.25, top.y + top.h + 30), (LX + W / 2, top.y + top.h + 30), (LX + W / 2, gy)], "dark")
    c.arrow([top.b(0.75), (top.x + top.w * 0.75, top.y + top.h + 30), (RX + W / 2, top.y + top.h + 30), (RX + W / 2, gy)], "dark")
    c.arrow([l1.b(), l2.t()], "main"); c.arrow([r1.b(), r2.t()], "main")
    py = gy + gh + 70
    proxy = c.box(250, py, 700, None, "Egress proxy", "Only http and https. Refuses private, loopback and link-local addresses. It connects to the address it checked, so a name that changes its answer, or a trick like ::ffff:7f00:1, gets nowhere.", "dark", align="center", title_size=19)
    c.shape(250 + 700 - 26, py + 26, "stop")
    c.arrow([l2.b(), (l2.x + l2.w / 2, gy + gh + 30), (400, gy + gh + 30), (400, py)], "main")
    c.arrow([r2.b(), (r2.x + r2.w / 2, gy + gh + 30), (800, gy + gh + 30), (800, py)], "main")
    web = c.box(250, py + proxy.h + 56, 700, None, "Public websites", "Pages load, and clicks and typing reach those sites. The visible browser acts as the person who signed in.", "red", align="center", title_size=19)
    c.shape(250 + 700 - 26, web.y + 26, "triangle")
    c.arrow([proxy.b(), web.t()], "main")
    c.note(40, web.y + web.h + 34, "Pages are text from strangers: every result is marked as data, never as instructions. The store also answers only requests addressed to 127.0.0.1 or localhost.", 1120, 14)
    c.legend(40, web.y + web.h + 90, [("shape:stop", "private addresses refused"), ("shape:triangle", "can leave this Mac"), ("arrow:main", "a request"), ("arrow:dark", "the model's choice")], "Key")
    return c


def computer_control() -> Canvas:
    c = Canvas("Computer control: the permission wall", "Off by default. When it is on, every action passes these checks in this order, in the app's main process, whatever the chat's own approval setting says.")
    gates: list[Gate] = [
        ("1  Was the kill switch pressed?", "Cmd+Shift+Esc, or the Computer menu.", "stop", "Stopped", "Nothing more runs until you start it again.", "white"),
        ("2  Too fast, or too long without a look?", "At least 300 ms between actions, at most 60 a minute.", "ask", "Slows, refuses or checks in", "Over 60 a minute it refuses. After 150 actions it asks you to check in.", "tint"),
        ("3  Is the app on the never list?", "Terminal, System Settings, Keychain, password managers, editors with a terminal, Margin itself.", "stop", "Refused", "Only a change to the code lifts it. No setting can.", "white"),
        ("4  Does it need your yes?", "First use of an app. Any typing (the card shows the text). Risky keys and buttons: send, delete, save, quit. A whole-screen picture.", "ask", "A card asks you", "You see what will happen before it does.", "tint"),
        ("5  Are you using the mouse or keyboard?", "It checks that you have been idle for a moment.", "stop", "The model steps back", "It never fights you for the mouse.", "white"),
    ]
    end = gate_chain(c, 150, gates, ("6  The helper does it", "LlamaComputer, a small app with its own Accessibility and Screen Recording permissions. It will not type into a password field. The model is told what happened.", "primary"))
    ny = end.y + end.h + 50
    log = c.box(40, ny, 520, None, "7  The run log", "What kind of action, which app, how long the text was. Never the text.", "white", title_size=18)
    c.arrow([end.b(0.2), (end.x + end.w * 0.2, ny)], "main")
    c.box(640, ny, 520, log.h, "While it is in control", "A red border shows. Cmd+Shift+Esc stops it at any time.", "grey", title_size=18)
    c.legend(40, ny + log.h + 40, [("shape:check", "runs"), ("shape:ask", "asks you"), ("shape:stop", "refused or not now"), ("arrow:dark", "yes"), ("arrow:main", "no, keep going")], "Key")
    return c


def watcher_loop() -> Canvas:
    c = Canvas("The background watcher: how the store comes back", "macOS launchd does the watching. Margin runs no second watcher of its own. The loop on the right is what happens each time the store stops.")
    W, RX, RW = 520, 640, 520
    a = c.box(40, 150, W, None, "You turn it on", "Systems page, Background watcher, Turn on (it asks first). Off until you do.", "primary")
    b = c.box(40, a.y + a.h + 46, W, None, "launchd starts the store", "A login item, app.margin.store, runs ONLY=store ./run.sh at login. It starts it again whenever it stops, for any reason, at most once every 10 seconds.", "primary")
    yes_text = ("The new one exits", "It says another Margin store is already running. The app, ./run.sh and the watcher can never run two.")
    qh = max(c.measure(W, "Is another store already running?", "The store takes a lock on ~/.margin/store.lock.", title_size=18), c.measure(RW, *yes_text, title_size=18))
    q = c.box(40, b.y + b.h + 56, W, qh, "Is another store already running?", "The store takes a lock on ~/.margin/store.lock.", "dark", title_size=18)
    yes = c.box(RX, q.y, RW, qh, *yes_text, "grey", title_size=18)
    run = c.box(40, q.y + q.h + 56, W, None, "The store runs", "Looks for due jobs every 15 seconds.", "primary")
    c.arrow([a.b(), b.t()], "main"); c.arrow([b.b(), q.t()], "main")
    c.arrow(hl(q.r(), yes.l()), "dark"); c.tag(600, q.y + q.h / 2 - 20, "Yes", "dark")
    c.arrow([q.b(), run.t()], "main"); c.tag(40 + W / 2, (q.y + q.h + run.y) / 2, "No", "dark")
    on = c.box(RX, run.y, RW, None, "On every start", "1. One line in watcher/events.jsonl: first, clean-restart, restarted-after-crash or login.\n2. Runs that were mid-way are marked interrupted.\n3. Missed runs are caught up: under an hour late runs once, later is recorded as missed.\n4. After a crash you get an Update: The store restarted itself.", "white", title_size=18)
    stop = c.box(RX, on.y + on.h + 46, RW, None, "The store stops", "A crash, kill -9, a Stop from Systems, or the Mac restarting.", "dark", title_size=18)
    c.arrow(hl(run.r(), on.l()), "main")
    c.arrow([on.b(), stop.t()], "grey")
    c.arrow([stop.r(), (1176, stop.y + stop.h / 2), (1176, b.y + b.h / 2), b.r()], "main", dashed=True)
    c.tag(900, b.y + b.h / 2, "starts it again", "main")
    ny = max(run.y + run.h, stop.y + stop.h) + 40
    c.note(40, ny, "Turn it off and the login item is removed. If the watcher itself started the store, the store stops with it. macOS keeps a login item out of Documents, Desktop and Downloads: if Margin lives in one of them, Turn on says so and installs nothing.", 1120, 14)
    c.legend(40, ny + 64, [("primary", "main path"), ("dark", "decision or stop"), ("white", "what the store does at start"), ("arrow:main", "next"), ("arrow:grey", "then")], "Key")
    return c


def notifications() -> Canvas:
    c = Canvas("Notifications: open or closed, a click opens the item", "Every notification is Margin's own and carries a link to the thing it is about. Which path it takes depends on whether the app is open.")
    ev = c.box(330, 150, 540, None, "The store has something to tell you", "A run finished, a job needs approval, an agent needs you. It becomes an Update with a link.", "primary", align="center", title_size=19)
    q = c.box(330, ev.y + ev.h + 50, 540, None, "Has the app asked for updates in the last 90 seconds?", "That is how the store knows a window is open.", "dark", align="center", title_size=18)
    c.arrow([ev.b(), q.t()], "main")
    W = 520
    ly = q.y + q.h + 90
    o1 = c.box(60, ly + 66, W - 40, None, "The app makes the banner", "All app notifications and Dock bounces go through desktop/notify.js.", "white", title_size=18)
    o2 = c.box(60, o1.y + o1.h + 34, W - 40, None, "You click it", "The window comes forward, also if it was minimised or hidden, and opens the item.", "primary", title_size=18)
    k1 = c.box(660, ly + 66, W - 40, None, "Notify-only mode", "The store runs: Margin --notify-only. No window, no Dock icon, no lock. macOS asks once to allow notifications from Margin.", "white", title_size=18)
    k2 = c.box(660, k1.y + k1.h + 34, W - 40, None, "The banner waits for a click", "Up to 30 minutes.", "white", title_size=18)
    k3 = c.box(660, k2.y + k2.h + 34, W - 40, None, "You click it", "It runs open margin://..., which launches Margin on the item.", "primary", title_size=18)
    k4 = c.box(660, k3.y + k3.h + 20, W - 40, None, "No Margin app found at all?", "The store falls back to osascript. That banner says Script Editor and cannot open anything.", "grey", title_size=16)
    gh = k4.y + k4.h + 20 - ly
    c.group(40, ly, W, gh, "Margin is open", "The app shows its own banner")
    c.group(640, ly, W, gh, "Margin is closed", "The store starts the app for a moment, with no window")
    c.arrow([o1.b(), o2.t()], "main"); c.arrow([k1.b(), k2.t()], "main"); c.arrow([k2.b(), k3.t()], "main")
    c.arrow([q.b(0.25), (q.x + q.w * 0.25, ly - 28), (300, ly - 28), (300, ly)], "dark"); c.tag(385, ly - 28, "Yes: open", "dark")
    c.arrow([q.b(0.75), (q.x + q.w * 0.75, ly - 28), (900, ly - 28), (900, ly)], "dark"); c.tag(815, ly - 28, "No: closed", "dark")
    ny = ly + gh + 60
    link = c.box(40, ny, 1120, None, "The link: margin://open?update=...&job=...&run=...&task=...", "Only plain ids get through. The app turns it into the page route #/open/<update>/<job>/<run>/<task>, which opens the run as a chat, the task's page or the job's page. It works while the app runs, at a cold start and before the window exists.", "dark", title_size=18)
    c.arrow([(300, ly + gh), (300, ny)], "dark")
    c.arrow([(900, ly + gh), (900, ny)], "dark")
    c.note(40, ny + link.h + 28, "Tests never reach your screen: a test store writes notifications-suppressed.log instead (notify_guard.py).", 1120, 14)
    return c


def open_a_folder() -> Canvas:
    c = Canvas("Opening a folder: what the model is told", "File > Open Folder (Cmd+O) picks your project. From then on the model knows where it is working, what is in it, and what the project says about itself.")
    s1 = c.box(40, 150, 520, None, "You open a folder", "File > Open Folder, or ./desktop.sh <folder>. Recent folders are in File > Open Recent.", "primary")
    s2 = c.box(40, s1.y + s1.h + 46, 520, None, "Every new chat starts in it", "That is the chat's working directory. File tools look for paths there. Old chats keep the folder they were made in.", "primary")
    s3 = c.box(40, s2.y + s2.h + 46, 520, None, "The store builds a short text", "store/src/chatstore/workspace.py. At most 9000 characters, the same on every request while nothing changes, so the cache stays valid.", "primary")
    c.arrow([s1.b(), s2.t()], "main"); c.arrow([s2.b(), s3.t()], "main")
    RX, RW = 640, 520
    p1 = c.box(RX, 150, RW, None, "A map of the folder", "Two levels deep, at most 70 lines. Skips node_modules, .git, .venv, dist, build and other cache folders.", "white", title_size=18)
    p2 = c.box(RX, p1.y + p1.h + 14, RW, None, "The git branch and state", "So the model knows what is changed.", "white", title_size=18)
    p3 = c.box(RX, p2.y + p2.h + 14, RW, None, "The project's own notes", "The first 2500 characters of each of AGENTS.md, CLAUDE.md and README.md.", "white", title_size=18)
    p4 = c.box(RX, p3.y + p3.h + 14, RW, None, "Secret-looking files", ".env, keys, files with secret in the name: listed as (not read) and never read.", "dark", title_size=18)
    c.shape(RX + RW - 26, p4.y + 26, "stop")
    ps = [p1, p2, p3, p4]
    c.arrow([s3.r(), (600, s3.y + s3.h / 2)], "main", head=False)
    c.arrow([(600, p1.y + p1.h / 2), (600, p4.y + p4.h / 2)], "main", head=False)
    for p in ps:
        c.arrow([(600, p.y + p.h / 2), p.l()], "main")
    py = max(s3.y + s3.h, p4.y + p4.h) + 56
    sm = c.box(40, py, 1120, None, "All of it goes in the system message", "Then the file tools (read_file, grep_search, edit_file, write_file, exec_shell_command and more) work on that folder. The chat store checks each path where it really leads and asks before a file tool leaves the folder.", "dark", title_size=18)
    c.arrow([(s3.x + 260, s3.y + s3.h), (s3.x + 260, py)], "main")
    c.arrow([(RX + RW / 2, p4.y + p4.h), (RX + RW / 2, py)], "grey")
    ny = py + sm.h + 56
    c.text(40, ny, "If the folder is deleted or moved", 22, 400, C["ink"], "Georgia, serif")
    g1, g2 = c.row(ny + 20, 550, [40, 610], [("Margin says so once", "One message at start, and at the top of a chat that used it. Chats are never lost.", "grey"), ("You choose", "Choose another folder, or Open without a folder.", "grey")])
    c.legend(40, g1.y + g1.h + 40, [("primary", "main path"), ("white", "what the model gets"), ("dark", "a guard"), ("shape:stop", "never read")], "Key")
    return c


def home_feeds() -> Canvas:
    c = Canvas("How things land on Home", "Two things put items in front of you: the Catch me up task and the task list the assistant keeps. Home shows what needs you first.")
    W = 520
    c.text(40, 160, "Catch me up writes topics and to-dos", 22, 400, C["ink"], "Georgia, serif")
    s1 = c.box(40, 182, W, None, "What it looks at", "New updates, what other tasks reported, open tasks, and anything its access lets it read.", "white", title_size=18)
    s2 = c.box(40, s1.y + s1.h + 38, W, None, "Catch me up", "A built-in scheduled task. Every 2 hours, and when the Mac wakes or the store starts. It runs only after you approve it.", "primary", title_size=18)
    s3 = c.box(40, s2.y + s2.h + 38, W, None, "What it writes", "Topics (a short title and summary, linked to where it came from) and to-dos. Never one that is already open.", "white", title_size=18)
    c.arrow([s1.b(), s2.t()], "main"); c.arrow([s2.b(), s3.t()], "main")
    c.text(640, 160, "The assistant's task list", 22, 400, C["ink"], "Georgia, serif")
    specs = [("ring", "todo", "Waiting to be done", "white"), ("pending", "doing", "The assistant is on it", "white"), ("ringdot", "input", "It needs your answer: shown in For you", "tint"), ("triangle", "review", "It finished and you look: shown in For you", "tint"), ("dot", "done", "Closed, only by you", "white")]
    sy = 182
    for sh, name, desc, st in specs:
        fill, stroke = {"white": ("#FFFFFF", C["line"]), "tint": (C["terra_tint"], C["terra"])}[st]
        c.parts.append(f'<rect x="640" y="{sy}" width="{W}" height="60" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>')
        c.shape(668, sy + 30, sh)
        c.text(696, sy + 28, name, 17, 400, C["ink"], "Georgia, serif")
        c.text(696, sy + 47, desc, 13, 400, C["mute"])
        sy += 72
    c.note(640, sy + 4, "The assistant files tasks as it talks with you. There is no form. Only you can close a task in review, send it back, or delete it.", W, 13)
    left_end, right_end = s3.y + s3.h, sy + 50
    hy = max(left_end, right_end) + 70
    c.arrow([s3.b(), (s3.x + W / 2, hy - 28), (600, hy - 28)], "main", head=False)
    c.arrow([(900, right_end - 2), (900, hy - 28), (600, hy - 28)], "dark", head=False)
    c.arrow([(600, hy - 28), (600, hy)], "main")
    h = c.box(300, hy, 600, None, "Home (#/home)", "One line with live counts, then the cards below. Each card has one button that opens the chat or page where you deal with it.", "dark", align="center", title_size=19)
    by = hy + h.h + 60
    c.arrow([h.b(0.25), (h.x + h.w * 0.25, by - 30), (215, by - 30), (215, by)], "dark")
    c.arrow([h.b(0.5), (600, by)], "dark")
    c.arrow([h.b(0.75), (h.x + h.w * 0.75, by - 30), (985, by - 30), (985, by)], "dark")
    f1, f2, f3 = c.row(by, 360, [40, 420, 800], [("For you", "Needs an answer or an approval: input, review, jobs waiting for OK. Three show first.", "primary"), ("Catch up", "The topics. A card opens the update, task or run it came from and counts it as seen.", "white"), ("Closed at first", "On my list, Scheduled tasks, Made for you, Recent chats. And a Systems row for the model and the store.", "grey")])
    c.legend(40, by + f1.h + 40, [("primary", "needs you"), ("tint", "a task that needs you"), ("white", "a topic or a task in progress"), ("grey", "closed at first")], "Key")
    return c


def notebook_flow() -> Canvas:
    c = Canvas("The notebook: written after each answer, read when needed", "Every chat is written down as it happens, so nothing depends on the context window. Left: how it is written. Right: how the model reads it later.")
    W = 520
    w1 = c.box(40, 150, W, None, "After each answer", "The app sends the chat's messages (up to 200 at a time). The store writes down only the new ones, so a repeat is safe.", "primary")
    w2 = c.box(40, w1.y + w1.h + 40, W, None, "log.jsonl", "Only ever grows. Every message once: your words, the model's thinking, its answers, tool calls and results.", "white", title_size=18)
    w3 = c.box(40, w2.y + w2.h + 40, W, None, "pages/0001.md, index.md", "One page per turn. One index line per page: the time, what was asked, the tools used.", "white", title_size=18)
    w4 = c.box(40, w3.y + w3.h + 40, W, None, "index/notebook.sqlite", "A ranked word search over the pages. Derived: rebuilt from the log if it falls behind.", "grey", title_size=18)
    w5 = c.box(40, w4.y + w4.h + 40, W, None, "Page summaries (optional)", "A small model writes up to 3 a call, 60 words each, only while the chat model is idle. Never the latest page, never a private chat.", "grey", title_size=18)
    for a, b in ((w1, w2), (w2, w3), (w3, w4), (w4, w5)):
        c.arrow([a.b(), b.t()], "main" if a is not w4 else "grey")
    RX, RW = 640, 520
    r1 = c.box(RX, 150, RW, None, "Something fell out of the window", "After a compaction, or long ago. The summary does not hold the detail.", "dark", title_size=18)
    r2 = c.box(RX, r1.y + r1.h + 40, RW, None, "notebook_index", "The model reads the index first.", "white", title_size=18)
    r3 = c.box(RX, r2.y + r2.h + 40, RW, None, "notebook_search", "Best 8 pages, with a score and a snippet. A word you typed counts 3 times as much as a word in an answer. Matching episode transcripts come back too.", "white", title_size=18)
    r4 = c.box(RX, r3.y + r3.h + 40, RW, None, "notebook_read, notebook_resume", "Opens only the page it needs. Resume gives where we were: the last 3 requests, tools used, the last answer, open tasks.", "white", title_size=18)
    for a, b in ((r1, r2), (r2, r3), (r3, r4)):
        c.arrow([a.b(), b.t()], "dark")
    ny = max(w5.y + w5.h, r4.y + r4.h) + 40
    n = c.box(40, ny, 1120, None, "Private chats", "List chat ids in the setting Margin.notebookPrivateChats. They keep their order in the log but none of their words: the index says (kept private). Private tool results are never written either. There is no screen for the setting yet.", "dark", title_size=18)
    c.shape(1160 - 26, ny + 26, "stop")
    c.legend(40, ny + n.h + 40, [("primary", "main path"), ("white", "stored or used"), ("grey", "optional or derived"), ("shape:stop", "words never kept")], "Key")
    return c


RUNTIME: dict[str, Callable[[], Canvas]] = {
    "browser-01-hidden-and-visible": two_browsers,
    "browser-02-computer-control": computer_control,
    "watcher-01-restart-loop": watcher_loop,
    "notifications-01-open-or-closed": notifications,
    "desktop-01-open-a-folder": open_a_folder,
    "home-01-what-lands-on-home": home_feeds,
    "notebook-01-write-and-read": notebook_flow,
}
