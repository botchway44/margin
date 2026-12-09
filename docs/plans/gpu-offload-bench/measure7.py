"""C-113 PR 5 (pre-digest + output_read): tool-result tokens and whole-prompt tokens for a long web page and a long email
thread, before (old clips: web 12,000 chars, mail 20,000, rest lost) vs after (digest.py), on the real model's tokenizer and chat template.
Only /apply-template and /tokenize are used (no generation), against a THROWAWAY llama-server on $BENCH_PORT (never 8123/8124/~/.margin).
Also proves nothing is lost: output_read pieces rebuild the whole text.
usage via run.sh: SPEC=" " BENCH_MODEL=<gguf> run.sh <label> measure7.py -c 8192
"""
import json, os, sys, tempfile, urllib.request
from pathlib import Path

BASE = f"http://127.0.0.1:{os.environ.get('BENCH_PORT', '8561')}"
HERE, WT, LABEL = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, f"{WT}/store/src")
from chatstore import digest, webtools  # noqa: E402
from chatstore.principles import CHAT_PRINCIPLES  # noqa: E402

digest.configure(digest.OutputStore(Path(tempfile.mkdtemp(prefix="bench-outputs-"))))  # a throwaway folder, never ~/.margin


def post(path, body):
    req = urllib.request.Request(BASE + path, json.dumps(body).encode(), {"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())


def n_tokens(text):
    return len(post("/tokenize", {"content": text, "add_special": False})["tokens"])


def prompt_tokens(messages, tools):
    return n_tokens(post("/apply-template", {"messages": messages, "tools": tools})["prompt"])


# ---- real-looking material: the repo's own docs
docs = [p.read_text() for p in sorted((Path(WT) / "docs").glob("*.md"))]
paras = [q.strip() for d in docs for q in d.split("\n\n") if 80 < len(q.strip()) < 900 and not q.strip().startswith(("```", "|", "#"))]
html = "<html><head><title>Margin handbook</title><style>a{}</style></head><body><nav><a href='/'>Home</a><a href='/docs'>Docs</a></nav><h1>Margin handbook</h1>"
for i, q in enumerate(paras[:120]):
    html += (f"<h2>Part {i // 6 + 1}</h2>" if i % 6 == 0 else "") + f"<p>{q.replace('<', '&lt;')} <a href='/ref/{i}'>more</a></p>"
html += "<footer>Copyright</footer></body></html>"
N = 22
msgs = [("Kofi Mensah", "Ama Owusu")[i % 2] for i in range(N)]
thread, quoted = "", ""
for i in range(N):
    new = paras[(2 * i) % len(paras)] + "\n\n" + paras[(2 * i + 1) % len(paras)]
    sender = msgs[i]
    body = f"{new}\n\nBest,\n{sender}\n{sender} | Operations | Acme Ltd, Accra\nThis email and any attachments are confidential and intended only for the addressee.\n"
    # newest message first, as it arrives: this reply, then everything quoted below it
    thread_i = body.replace("\nBest,", "\n\nBest,") + (f"\nOn Mon, {i + 1} Nov 2026 at 09:00, {msgs[i - 1]} <x@example.com> wrote:\n" + "\n".join("> " + l for l in quoted.splitlines()) if quoted else "")
    quoted = thread_i
thread = thread_i
LATEST = thread.split("\nOn Mon,")[0]

# ---- before = the old clips; after = the real code paths
page_text = digest.html_to_text(html, "https://example.com/a/")[1]
before_web = webtools.UNTRUSTED + "\nURL: https://example.com/a/\nTitle: Margin handbook\n\n" + page_text[:12000].rstrip() + "\n\n[Clipped at 12000 characters. The page is longer; ask for a larger max_chars or follow a link.]"


class Stub:
    def get(self, url):
        return webtools.Page(url, "text/html", html.encode(), "utf-8")


after_web = webtools.fetch("https://example.com/a/", fetcher=Stub())
before_mail = thread[:20000] + (f"\n[cut: the message is longer than 20000 characters]" if len(thread) > 20000 else "")
after_mail = digest.email_latest(thread, private=True, limit=digest.CHAT_CLIP)

ui = json.load(open(f"{HERE}/uitools.json"))["browser"]
after_tools = ui + [{"type": "function", "function": {"name": "output_read", "description": "Read more of a long result that ends with [full text: output_read id=...].",
                     "parameters": {"type": "object", "properties": {"id": {"type": "string", "description": "The id from the [full text: ...] line"}, "length": {"type": "number", "description": "Characters to read (default 4000, at most 8000)"}, "offset": {"type": "number", "description": "First character (default 0)"}}, "required": ["id"]}}}]
system = {"role": "system", "content": CHAT_PRINCIPLES}


def conv(tool_name, args, result):
    return [system, {"role": "user", "content": "Please read this and tell me what matters."},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": tool_name, "arguments": json.dumps(args)}}]},
            {"role": "tool", "tool_call_id": "c1", "content": result}]


def rebuild(text):
    ident = text.split("output_read id=")[1].split("]")[0]
    out, offset = "", 0
    while True:
        piece = digest.output_read(ident, offset, 8000)
        body, _, foot = piece.rpartition("\n[")
        out += body
        offset += len(body)
        if foot.startswith("end of text"):
            return out


rows = {}
for name, tool, args, before, after, original in (("web page", "web_fetch", {"url": "https://example.com/a/"}, before_web, after_web, None), ("email thread", "gmail_read", {"id": "m1"}, before_mail, after_mail, thread)):
    saved = rebuild(after)
    rows[name] = {"source_chars": len(page_text) if original is None else len(original),
                  "before_chars": len(before), "after_chars": len(after),
                  "before_result_tokens": n_tokens(before), "after_result_tokens": n_tokens(after),
                  "before_prompt_tokens": prompt_tokens(conv(tool, args, before), ui), "after_prompt_tokens": prompt_tokens(conv(tool, args, after), after_tools),
                  "rebuilt_equals_source": saved == (page_text if original is None else original),
                  "before_lost_chars": max(0, (len(page_text) if original is None else len(original)) - len(before)),
                  "output_read_pieces_to_rebuild": len(saved) // 8000 + 1}
rows["email_latest_text"] = {"latest_message_chars": len(LATEST), "after_contains_latest": LATEST.split("\n")[0] in after_mail}
rows["output_read_tool_tokens"] = prompt_tokens([system, {"role": "user", "content": "hi"}], after_tools) - prompt_tokens([system, {"role": "user", "content": "hi"}], ui)
print(json.dumps(rows, indent=1))
json.dump(rows, open(f"{os.environ.get('BENCH_OUT', '.')}/pr5-{LABEL}.json", "w"), indent=1)
