"""C-113 PR 3: what the trim policy costs on the real model. A tool loop grows one page at a time past the request limit; each
request is trimmed by the OLD policy (stub the oldest results just under the limit, forgotten next request) or the NEW one
(deep to 70% of the limit, remembered). Reports tokens re-read and seconds summed over the whole loop.
usage via run.sh: measure4.py <label>; runs the old policy, then the new one, on the same server (cache erased between). Token counts use the real tokenizer (the UI calibrates its estimate to it).
"""
import json, os, sys
HERE, WT, LABEL = sys.argv[1], sys.argv[2], sys.argv[3]
exec(open(f"{HERE}/measure.py").read().split("# 1. sizes")[0])
CTX = 32768
LIMIT = int(CTX * 0.85)  # COMPACTION.REQUEST_LIMIT
TARGET = None
KEEP = 2
STUB = lambda n: f"[This tool result was removed to fit the context window (it had {n} characters). Call the tool again if you still need it.]"


def build(n):
    msgs = [sysA]
    for i in range(n):
        msgs += [{"role": "user", "content": f"Read page {i} and tell me the point."},
                 {"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {"name": "web_fetch", "arguments": json.dumps({"url": f"https://example.com/{i}"})}}]},
                 {"role": "tool", "tool_call_id": f"c{i}", "content": f"UNTRUSTED\npage {i} " + PAGE[i % 7:] },
                 {"role": "assistant", "content": f"Point {i}: " + ANSWER[:600]}]
    msgs.append({"role": "user", "content": "Now compare them."})
    return msgs


remembered = set()
def fit(msgs):
    size = lambda m: len(tokens(m, chat_tools))
    out = [dict(x) for x in msgs]
    tools = [i for i, x in enumerate(out) if x["role"] == "tool"]
    if TARGET:
        for i in tools:
            if out[i]["tool_call_id"] in remembered:
                out[i]["content"] = STUB(len(msgs[i]["content"]))
    total = size(out)
    if total <= LIMIT:
        return out, total
    goal = int(LIMIT * TARGET) if TARGET else LIMIT
    for i in tools[:-KEEP]:
        if total <= goal:
            break
        if len(out[i]["content"]) >= 300:
            out[i]["content"] = STUB(len(msgs[i]["content"]))
            remembered.add(out[i]["tool_call_id"])
            total = size(out)  # real tokens, calibrated like the UI's estimate
    return out, total


def run(policy):
    global TARGET
    TARGET = 0.7 if policy == "new" else None
    remembered.clear()
    erase()
    rows = []
    for n in range(8, 26):
        req, total = fit(build(n))
        r, _ = chat(req, chat_tools, max_tokens=1)
        rows.append({"pages": n, "request_tokens": total, "prompt_n": r["prompt_n"], "cache_n": r["cache_n"], "prompt_ms": r["prompt_ms"], "wall_s": r["wall_s"]})
        print(policy, rows[-1], flush=True)
    return {"policy": policy, "requests": len(rows), "tokens_reread": sum(x["prompt_n"] for x in rows), "seconds": round(sum(x["prompt_ms"] for x in rows) / 1000, 1),
            "big_rereads_over_8000_tokens": sum(1 for x in rows if x["prompt_n"] > 8000), "rows": rows}


results = {p: run(p) for p in ("old", "new")}
print(json.dumps({p: {k: v for k, v in r.items() if k != "rows"} for p, r in results.items()}))
json.dump(results, open(f"{os.environ['BENCH_OUT']}/result-{LABEL}.json", "w"), indent=1)
