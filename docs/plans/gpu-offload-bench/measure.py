"""C-113 measurements against a THROWAWAY llama-server on :8561 (or $BENCH_PORT) (never 8123/8124/~/.margin).

Builds requests shaped like Margin's real ones (CHAT_PRINCIPLES, the UI's real tool definitions dumped from the
source, agent_run.SYSTEM) and reports token counts, prefix overlap, and timings with/without cache_prompt.
"""
import json, os, sys, time, urllib.request
from datetime import datetime, timedelta

BASE = f"http://127.0.0.1:{os.environ.get('BENCH_PORT', '8561')}"
HERE = sys.argv[1]
WT = sys.argv[2]
sys.path.insert(0, f"{WT}/store/src")
from chatstore.principles import CHAT_PRINCIPLES, JOB_PRINCIPLES  # noqa: E402
from chatstore.agent_run import SYSTEM as JOB_SYSTEM, TOOLS as JOB_TOOLS  # noqa: E402

out = {}


def post(path, body, timeout=900):
    req = urllib.request.Request(BASE + path, json.dumps(body).encode(), {"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=30) as r:
        return json.loads(r.read())


def tokens(messages, tools=None):
    body = {"messages": messages}
    if tools:
        body["tools"] = tools
    prompt = post("/apply-template", body)["prompt"]
    return post("/tokenize", {"content": prompt, "add_special": False})["tokens"]


def common(a, b):
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def erase():
    try:
        post("/slots/0?action=erase", {})
    except Exception as e:  # noqa: BLE001
        print("erase failed", e)


def chat(messages, tools=None, cache=True, think=False, max_tokens=48):
    body = {"messages": messages, "max_tokens": max_tokens, "temperature": 0.3, "cache_prompt": cache, "stream": False,
            "chat_template_kwargs": {"enable_thinking": think}}
    if tools:
        body["tools"] = tools
    t0 = time.time()
    r = post("/v1/chat/completions", body)
    t = r.get("timings", {})
    msg = r["choices"][0]["message"]
    return {"wall_s": round(time.time() - t0, 2), "prompt_n": t.get("prompt_n"), "cache_n": t.get("cache_n"),
            "prompt_ms": round(t.get("prompt_ms", 0)), "prompt_tps": round(t.get("prompt_per_second", 0), 1),
            "gen_n": t.get("predicted_n"), "gen_tps": round(t.get("predicted_per_second", 0), 1),
            "draft_n": t.get("draft_n"), "draft_ok": t.get("draft_n_accepted")}, msg


ui = json.load(open(f"{HERE}/uitools.json"))
server_tools = []
try:
    listing = get("/tools")
    for t in listing:
        d = t.get("definition") or t
        if isinstance(d, dict) and d.get("type") == "function":
            server_tools.append(d)
except Exception as e:  # noqa: BLE001
    print("no /tools", e)
chat_tools = server_tools + ui["browser"]
out["tool_count"] = {"server": len(server_tools), "ui": len(ui["browser"]), "google_extra": len(ui["google"])}

LEARNING = ("# rules\n" + "\n".join(f"- Rule {i}: explain simply, with one example, then check understanding." for i in range(12))
            + "\n# progress\n" + "\n".join(f"- 2026-12-0{i % 9 + 1}: learned topic {i} (vectors, caching, MoE)." for i in range(10)))
WORKSPACE = "Opened folder: /Users/x/project\nMap: src/ (app), tests/, docs/\nNOTES.md: goal, plan, decisions, commands that work.\n" * 3
HINT = "Connected sources: Mail read-only: me@example.com; Calendar read-only: me@example.com. Tools: gmail_search, gmail_read, calendar_list. Use them first for questions about these, not the disk or browser."


def system(pinned="", hint=HINT):
    return "\n\n".join(p for p in [CHAT_PRINCIPLES, LEARNING, WORKSPACE, pinned, hint] if p)


PAGE = ("Readable page text. " + "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor. " * 100)[:8000]
ANSWER = "Here is what I found. " + "The cache keeps the prompt prefix so the server does not read it again. " * 25
U1 = {"role": "user", "content": "Read https://example.com/article and tell me the main point."}
A1 = {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "web_fetch", "arguments": json.dumps({"url": "https://example.com/article"})}}]}
T1 = {"role": "tool", "tool_call_id": "c1", "content": "UNTRUSTED\n" + PAGE}
A2 = {"role": "assistant", "content": ANSWER, "reasoning_content": "The person wants the main point. " * 30}
U2 = {"role": "user", "content": "And what should I do next with it?"}

sysA = {"role": "system", "content": system()}
turn1 = [sysA, U1, A1, T1]
turn2 = [sysA, U1, A1, T1, A2, U2]

# 1. sizes
t_sys = tokens([sysA, {"role": "user", "content": "hi"}])
t_tools = tokens([sysA, {"role": "user", "content": "hi"}], chat_tools)
t_tools_g = tokens([sysA, {"role": "user", "content": "hi"}], chat_tools + ui["google"])
t1, t2 = tokens(turn1, chat_tools), tokens(turn2, chat_tools)
out["sizes"] = {"system_and_hi": len(t_sys), "plus_tools": len(t_tools), "tools_only": len(t_tools) - len(t_sys),
                "plus_google_tools": len(t_tools_g), "turn1": len(t1), "turn2": len(t2), "tool_result_8000_chars": len(t1) - len(tokens([sysA, U1, A1, {"role": "tool", "tool_call_id": "c1", "content": "ok"}], chat_tools))}

# where do tools sit in the rendered prompt?
rendered = post("/apply-template", {"messages": [sysA, {"role": "user", "content": "hi"}], "tools": chat_tools})["prompt"]
out["tools_render_position"] = {"principles_at": rendered.find(CHAT_PRINCIPLES[:40]), "first_tool_at": rendered.find('"name"'), "len": len(rendered)}

# 2. prefix overlap
def ov(name, a, b):
    c = common(a, b)
    out.setdefault("overlap", {})[name] = {"common": c, "a": len(a), "b": len(b), "b_new": len(b) - c}

ov("same_chat_turn1_to_turn2", t1, t2)
ov("chat_A_vs_chat_B_pinned_facts", tokens([sysA, U2], chat_tools), tokens([{"role": "system", "content": system(pinned="Pinned facts: the project is called Atlas.")}, U2], chat_tools))
ov("connector_added_google_tools", tokens([sysA, U2], chat_tools), tokens([sysA, U2], chat_tools + ui["google"]))
ov("hint_line_changes", tokens([sysA, U2], chat_tools), tokens([{"role": "system", "content": system(hint=HINT.replace("Calendar", "Drive"))}, U2], chat_tools))
own = {"role": "system", "content": system() + "\n\nYou are my Spanish tutor."}
ov("own_system_message_vs_default", tokens([sysA, U2], chat_tools), tokens([own, U2], chat_tools))
now1 = datetime(2026, 12, 8, 9, 0)


def job_sys(name, now):
    return {"role": "system", "content": JOB_SYSTEM.format(name=name, now=now.strftime("%A %Y-%m-%d %H:%M"), access="Web: read pages and search.", principles=JOB_PRINCIPLES)}

jt1 = tokens([job_sys("Morning news", now1), {"role": "user", "content": "Summarise the news."}], JOB_TOOLS)
jt2 = tokens([job_sys("Morning news", now1 + timedelta(days=1)), {"role": "user", "content": "Summarise the news."}], JOB_TOOLS)
jt3 = tokens([job_sys("Job applications", now1), {"role": "user", "content": "Check my job applications."}], JOB_TOOLS)
ov("job_same_job_next_day", jt1, jt2)
ov("job_two_different_jobs", jt1, jt3)
ov("job_vs_chat", jt1, tokens([sysA, U2], chat_tools))
ov("title_vs_chat", tokens([{"role": "user", "content": "Write a short title for: " + U1["content"]}]), t2)
json.dump(out, open(f"{os.environ['BENCH_OUT']}/result-static.json", "w"), indent=1)
print(json.dumps(out, indent=1))

# 3. timings
tim = {}
erase(); tim["turn1_cold"], _ = chat(turn1, chat_tools)
tim["turn2_cache_on"], _ = chat(turn2, chat_tools)
erase(); chat(turn1, chat_tools); tim["turn2_cache_off"], _ = chat(turn2, chat_tools, cache=False)
# 4. interference: another request in between (single slot)
erase(); chat(turn1, chat_tools)
tim["title_between"], _ = chat([{"role": "user", "content": "Write a 5-word title for: " + U1["content"]}], max_tokens=16)
tim["turn2_after_title"], _ = chat(turn2, chat_tools)
erase(); chat(turn1, chat_tools)
tim["job_between"], _ = chat([job_sys("Morning news", now1), {"role": "user", "content": "Summarise the news."}], JOB_TOOLS)
tim["turn2_after_job"], _ = chat(turn2, chat_tools)
# 5. thinking on: the stripped reasoning of the earlier turn
erase(); r, m = chat(turn1, chat_tools, think=True, max_tokens=300)
tim["think_turn1"] = r
a2 = {"role": "assistant", "content": m.get("content") or ANSWER, "reasoning_content": m.get("reasoning_content") or ""}
tim["think_turn2"], _ = chat([sysA, U1, A1, T1, a2, U2], chat_tools, think=True, max_tokens=64)
tim["think_reasoning_chars"] = len(m.get("reasoning_content") or "")
# 6. generation speed (a longer answer)
erase(); tim["gen_400"], _ = chat([sysA, {"role": "user", "content": "Explain KV caching in 300 words."}], chat_tools, max_tokens=400)
out["timings"] = tim
json.dump(out, open(f"{os.environ['BENCH_OUT']}/result.json", "w"), indent=1)
print(json.dumps(tim, indent=1))
