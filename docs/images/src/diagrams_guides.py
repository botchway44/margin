"""Diagrams for the guide docs: install, release, Google and security. Same look as diagrams.py (helpers in style.py); registered there.

Every box was checked against the doc that shows the picture and the code it names.
"""

from __future__ import annotations

from collections.abc import Callable

from style import C, Canvas, hl


def first_run() -> Canvas:
    c = Canvas("Install and first run", "Three free programs and one model file, once. Then the app checks them itself. About 15 minutes, mostly the model download.")
    W, LW = 350, 520
    a1, a2, a3 = c.row(150, W, [40, 425, 810], [("1  llama.cpp", "brew install llama.cpp. Margin finds llama-server on your PATH, in /opt/homebrew/bin, /usr/local/bin, ~/.local/bin, or ~/.local/share/llama.cpp/bin.", "white"), ("2  A model file", "One .gguf file in ~/.margin/models (or LM Studio's folder). Qwen2.5 3B is about 2 GB and needs no account.", "white"), ("3  uv", "brew install uv. It runs the chat store and fetches Python 3.12 for you.", "white")], title_size=18)
    bus = 150 + a1.h + 28
    for a in (a1, a2, a3):
        c.arrow([a.b(), (a.x + W / 2, bus)], "main", head=False)
    c.arrow([(a1.x + W / 2, bus), (a3.x + W / 2, bus)], "main", head=False)
    s4 = c.box(40, bus + 28, LW, None, "4  Download Margin and drag it to Applications", "The dmg or the zip from the Releases page. Apple Silicon, macOS 12 or later.", "primary", title_size=18)
    c.arrow([(300, bus), s4.t((300 - 40) / LW)], "main")
    g1 = c.box(40, s4.y + s4.h + 56, LW, None, "First open: does macOS block it?", "Margin is not signed with an Apple Developer ID. You may see: cannot be opened because the developer cannot be verified, or: is damaged. The app is not damaged.", "dark", title_size=18)
    c.arrow([s4.b(), g1.t()], "main")
    f1 = c.box(640, g1.y, LW, None, "Yes: do one of these, once", "Right-click Margin, choose Open, then Open again in the dialog. Or in Terminal: xattr -dr com.apple.quarantine /Applications/Margin.app", "tint", title_size=18)
    c.arrow(hl(g1.r(), f1.l()), "dark"); c.tag(600, g1.y + g1.h / 2 - 20, "Yes", "dark")
    chk = c.box(40, max(g1.y + g1.h, f1.y + f1.h) + 70, LW, None, "Does the app find all three?", "llama-server, a .gguf model and uv. The check runs every time the app opens.", "dark", title_size=18)
    c.arrow([g1.b(0.2), chk.t(0.2)], "main"); c.tag(g1.x + LW * 0.2, (g1.y + g1.h + chk.y) / 2 + 0, "No", "dark")
    c.arrow([f1.b(0.3), (f1.x + LW * 0.3, chk.y - 30), (chk.x + LW * 0.8, chk.y - 30), chk.t(0.8)], "main"); c.tag(f1.x + LW * 0.3, chk.y - 30, "then", "plain")
    setup = c.box(640, chk.y, LW, None, "No: the setup screen", "It says exactly what is missing. Buttons: Open the setup guide, and Try again. Install it, press Try again.", "grey", title_size=18)
    c.arrow(hl(chk.r(), setup.l()), "dark"); c.tag(600, chk.y + chk.h / 2 - 20, "No", "dark")
    go = c.box(40, chk.y + chk.h + 56, LW, None, "Yes: the model loads", "run.sh starts the model and the store. The first start takes a minute or more. The chat opens by itself.", "primary", title_size=18)
    c.arrow([chk.b(), go.t()], "main"); c.tag(chk.x + 260, (chk.y + chk.h + go.y) / 2, "Yes", "dark")
    c.arrow([setup.b(0.8), (setup.x + setup.w * 0.8, go.y + go.h / 2), go.r()], "grey", dashed=True); c.tag(setup.x + setup.w * 0.8, go.y + go.h / 2 - 22, "Try again", "grey")
    oy = go.y + go.h + 56
    c.text(40, oy, "Optional", 22, 400, C["ink"], "Georgia, serif")
    o1, o2 = c.row(oy + 20, 550, [40, 610], [("Docker", "Install OrbStack or Docker Desktop and start it. Margin starts the containers itself from Home > Systems: the sandbox, the Phoenix trace viewer and local web search. Without Docker, the rest works.", "grey"), ("Google", "Create your own Google client and connect it, read-only. See google-connector.md.", "grey")])
    c.legend(40, o1.y + o1.h + 40, [("primary", "main path"), ("dark", "a check"), ("tint", "a one-time step"), ("grey", "optional or a retry")], "Key")
    return c


def release_pipeline() -> Canvas:
    c = Canvas("Building a release", "One command runs nine steps and stops at the first failure. It never tags, uploads or publishes. Only the owner publishes, by hand.")
    W = 350
    top = 150
    heads = [("Prove and build", "Steps 1 to 4"), ("Check what was built", "Steps 5 to 7"), ("Write the results", "Steps 8 and 9")]
    XS = [40, 425, 810]
    for x, (h, n) in zip(XS, heads):
        c.text(x, top + 20, h, 23, 400, C["ink"], "Georgia, serif")
        c.text(x, top + 42, n, 13, 400, C["mute"])
    cols = [
        [("1  The scanner finds a planted problem", "A positive control first, so a clean result can be trusted.", "dark"), ("2  Build the chat UI", "From a clean environment. Only 127.0.0.1:8124 may be baked in, and no Llama mark or name.", "white"), ("3  Run the tests", "The brand guard, the desktop tests and the store tests.", "white"), ("4  Package", "Stage run.sh, store, browser, scripts, the UI, docs and licenses. electron-builder makes an unsigned dmg and zip for Apple Silicon.", "primary")],
        [("5  Scan the packaged app", "No personal files, no secrets, no Llama mark. The notices are inside. Ad-hoc signed, no Developer ID.", "dark"), ("6  Open the dmg and the zip", "The dmg mounts and holds Margin.app, and is scanned again. The zip holds the notices.", "white"), ("7  Start the packaged app", "On a throwaway HOME and spare ports (18123, 18124). It must open on the setup screen.", "white")],
        [("8  SHA256SUMS", "A checksum for each file, written and then checked.", "white"), ("9  Release notes draft", "RELEASE-NOTES-DRAFT.md, from RELEASE_NOTES.md plus the checksums.", "white")],
    ]
    ends = []
    prev_last = None
    for x, specs in zip(XS, cols):
        y = top + 66
        boxes = []
        for t, b, st in specs:
            bx = c.box(x, y, W, None, t, b, st, title_size=17)
            boxes.append(bx)
            y = bx.y + bx.h + 30
        for a, b in zip(boxes, boxes[1:]):
            c.arrow([a.b(), b.t()], "main")
        if prev_last is not None:
            c.arrow(hl(prev_last.r(), boxes[0].l()), "main")
        prev_last = boxes[-1]
        ends.append(y)
    oy = max(ends) + 20
    out = c.box(40, oy, 1120, None, "What comes out", "Margin-<version>-mac-arm64.dmg and .zip, SHA256SUMS, RELEASE-NOTES-DRAFT.md and mac-arm64/Margin.app.", "primary", title_size=18)
    gy = oy + out.h + 56
    g1, g2 = c.row(gy, 550, [40, 610], [("On GitHub", "The release workflow runs the same script on a macOS runner, started by hand. It uploads the files as workflow artifacts. If you type a tag, it makes a draft release. It never publishes and never tags.", "grey"), ("By hand, only the owner", "Set the version in desktop/package.json. Tag it. Create a GitHub release. Upload the zip and dmg. Use the draft notes. Review, then publish.", "dark")], title_size=18)
    c.legend(40, g1.y + g1.h + 40, [("primary", "main path"), ("dark", "a check that can stop it"), ("white", "a step"), ("grey", "optional")], "Key")
    return c


def google_flow() -> Canvas:
    c = Canvas("Google: from your client file to an answer", "Read-only. You make your own Google client once, sign in once per account, and from then on the store does the work, even with the app closed.")
    W = 350
    c.text(40, 160, "Once, in your own Google project (about 10 minutes)", 22, 400, C["ink"], "Georgia, serif")
    a1, a2, a3 = c.row(176, W, [40, 425, 810], [("1  Project and APIs", "Create a project at console.cloud.google.com. Turn on the five APIs: Gmail, Calendar, Drive, People and Tasks.", "white"), ("2  Consent screen", "External, with you as a test user. Add the five read-only scopes under Data access.", "white"), ("3  Desktop client", "Create an OAuth client of type Desktop app and download its JSON file.", "white")], title_size=18)
    c.arrow(hl(a1.r(), a2.l()), "main"); c.arrow(hl(a2.r(), a3.l()), "main")
    y2 = 176 + a1.h + 56
    c.text(40, y2 - 12, "In Margin", 22, 400, C["ink"], "Georgia, serif")
    b1, b2, b3 = c.row(y2 + 4, W, [40, 425, 810], [("4  Upload the file", "Settings > Connectors > Google. A Web client is refused. Its secret goes to the Keychain, not a file.", "primary"), ("5  Connect", "The app opens Google's own page in your normal browser (Authorization Code with PKCE). You sign in there. Margin never sees your password.", "primary"), ("6  The token is kept", "The store gets a refresh token and keeps it in the Keychain, service margin-google, one item per account. Access tokens live in memory only.", "primary")], title_size=18)
    c.arrow(hl(b1.r(), b2.l()), "main"); c.arrow(hl(b2.r(), b3.l()), "main")
    y3 = y2 + 4 + b1.h + 70
    c.text(40, y3 - 12, "Every time it is used", 22, 400, C["ink"], "Georgia, serif")
    d1, d2, d3, d4 = c.row(y3 + 4, 262, [40, 322, 604, 886], [("A chat or a job asks", "A job may use only the accounts ticked in its Access list. You approved that list.", "white"), ("The per-tool setting", "Not Blocked. Read fresh at each call.", "dark"), ("The store calls Google", "Only https to googleapis.com. No redirects followed. No send, change or delete scope exists.", "red"), ("The answer comes back", "Starts with UNTRUSTED: strangers wrote it. A long text is cut to head and tail, with an output_read id.", "white")], title_size=17)
    c.shape(604 + 262 - 22, y3 + 4 + 26, "triangle")
    for a, b in zip((d1, d2, d3), (d2, d3, d4)):
        c.arrow(hl(a.r(), b.l()), "main")
    ny = y3 + 4 + d1.h + 40
    n1, n2 = c.row(ny, 550, [40, 610], [("Where the words go", "To your own disk, in the chat and in a job's run history. The notebook leaves Google text out by default (a setting). The Phoenix traces always leave out Google tool inputs and results.", "grey"), ("When it stops working", "While the consent screen is in Testing mode, each sign-in expires after about 7 days. The account shows needs reconnecting, and a job asks you to sign in again.", "grey")], title_size=18)
    c.legend(40, n1.y + n1.h + 40, [("primary", "set up once"), ("dark", "a gate"), ("shape:triangle", "can leave this Mac"), ("arrow:main", "next")], "Key")
    return c


def trust_boundaries() -> Canvas:
    c = Canvas("Trust boundaries: who decides, who is only believed", "The model proposes. Fixed code decides. You approve what matters. Text from strangers is data, never an order.")
    p = c.box(40, 150, 350, None, "You decide", "Approve a job's exact text in a native dialog. Answer a card: Allow once, Always allow this folder, Reject. Set what asks first.", "white", title_size=18)
    m = c.box(425, 150, 350, p.h, "The model proposes", "It asks for tool calls. It is never given more than the job was approved for.", "primary", title_size=18)
    st = c.box(810, 150, 350, p.h, "Strangers' text", "Web pages, mail, files and tool results. Marked as data, never as instructions.", "grey", title_size=18)
    c.arrow(hl(st.l(), m.r()), "grey", dashed=True)
    gy = 150 + p.h + 110
    c.text(640, gy - 46, "Fixed code on this Mac checks every call", 22, 400, C["ink"], "Georgia, serif")
    W = 262
    xs = [40, 322, 604, 886]
    gs = c.row(gy, W, xs, [("Folder guard", "The store judges where a path really leads. ~/.margin is never allowed, by any setting.", "dark"), ("Approval signature", "A job runs only if its exact text still matches the signature. The key is kept encrypted by the Keychain.", "dark"), ("Per-tool permissions", "Blocked, Needs approval or Always allow, read again at each call. A job's list is a ceiling.", "dark"), ("The page token", "Routes that change accounts need a token only the app's page can get. The store answers only 127.0.0.1 or localhost.", "dark")], title_size=17)
    bus = gy - 22
    c.arrow([p.b(), (p.x + p.w / 2, bus)], "dark", head=False)
    c.arrow([m.b(), (m.x + m.w / 2, bus)], "dark", head=False)
    c.arrow([(gs[0].x + W / 2, bus), (gs[3].x + W / 2, bus)], "dark", head=False)
    for g in gs:
        c.arrow([(g.x + W / 2, bus), g.t()], "dark")
    ry = gy + gs[0].h + 56
    ok = c.box(250, ry, 700, None, "A call runs only if every check agrees", "Then it runs where its tool lives: the model server, the store, a container, a browser or an account. Anything private stays out of the notebook and the traces.", "dark", align="center", title_size=19)
    c.shape(250 + 700 - 26, ry + 26, "check")
    for g in gs:
        c.arrow([g.b(), (g.x + 131, ry - 28)], "dark", head=False)
    c.arrow([(gs[0].x + 131, ry - 28), (gs[3].x + 131, ry - 28)], "dark", head=False)
    c.arrow([(600, ry - 28), (600, ry)], "dark")
    ly = ry + ok.h + 56
    c.text(40, ly - 14, "Known limits, stated openly", 22, 400, C["ink"], "Georgia, serif")
    l1, l2, l3 = c.row(ly + 6, W * 1.3, [40, 40 + 366, 40 + 732], [("The shell tool takes free text", "It is scanned for obvious paths only. A command that builds a path as it runs is not seen. Always allow this folder never covers it.", "grey"), ("A link can be swapped", "Between the check and the moment a tool opens the file. A narrow window, not closed.", "grey"), ("Programs running as you", "Can read the Keychain entries, and can load the app's page to ask for its token.", "grey")], title_size=17)
    c.legend(40, l1.y + l1.h + 40, [("primary", "proposes"), ("dark", "decides"), ("grey", "believed only as data, or a limit"), ("shape:check", "runs")], "Key")
    return c


GUIDES: dict[str, Callable[[], Canvas]] = {
    "install-01-first-run": first_run,
    "release-01-build-pipeline": release_pipeline,
    "google-01-connect-and-use": google_flow,
    "security-01-trust-boundaries": trust_boundaries,
}
