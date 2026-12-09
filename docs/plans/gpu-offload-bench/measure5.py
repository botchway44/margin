"""C-113 PR 2: what a connector appearing mid-chat costs, with the tool list changing (before) or frozen per chat (after).
A chat of 7 turns, each reading one 8,000-character page (about 1.5k tokens). After turn 3 an account is connected:
BEFORE: the Google tools join the tool list, the connected-sources line appears, and the schedule tools' text names the new
connector (all of it ahead of the chat). AFTER: the chat keeps its tool list and its connector lines, so nothing ahead of the chat moves.
Reports tokens re-read and seconds per turn and in total, cache erased before each run.
usage via run.sh: measure5.py <label>
"""
import copy, json, os, sys
HERE, WT, LABEL = sys.argv[1], sys.argv[2], sys.argv[3]
exec(open(f"{HERE}/measure.py").read().split("# 1. sizes")[0])
PINNED = "Pinned facts: the project is called Atlas."
JOBS = "Connectors a scheduled job may use (the `access` argument of schedule_create and schedule_update):\n- web: Public web. On by default.\n- sandbox: Sandbox machine. On by default."
JOBS_NEW = JOBS + "\n- google: Mail and calendar. Needs accounts (connected: me@example.com)."


def with_connector_text(tools, text):
    out = copy.deepcopy(tools)
    for t in out:
        if t["function"]["name"] == "schedule_create":
            t["function"]["description"] += "\nConnectors:\n" + text
    return out


import random
RUN_ID = f"run {random.random()}"  # a prefix no earlier request shares, since the slot cannot always be erased (needs --slot-save-path)


def sysmsg(order, hint, jobs):
    if order == "old":
        parts = [RUN_ID, CHAT_PRINCIPLES, LEARNING, WORKSPACE, PINNED, hint]
    else:
        parts = [RUN_ID, CHAT_PRINCIPLES, LEARNING, WORKSPACE, hint, PINNED, jobs]
    return {"role": "system", "content": "\n\n".join(p for p in parts if p)}


def fresh_run():
    global RUN_ID
    RUN_ID = f"run {random.random()}"


def history(n):
    msgs = []
    for i in range(n):
        msgs += [{"role": "user", "content": f"Read page {i} and tell me the point."},
                 {"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {"name": "web_fetch", "arguments": json.dumps({"url": f"https://example.com/{i}"})}}]},
                 {"role": "tool", "tool_call_id": f"c{i}", "content": f"UNTRUSTED\npage {i} " + PAGE[i % 7:]},
                 {"role": "assistant", "content": f"Point {i}: " + ANSWER[:300]}]
    return msgs


BASE_TOOLS = chat_tools
GOOGLE_TOOLS = chat_tools + ui["google"]


def run(mode):
    erase()
    fresh_run()
    rows = []
    for turn in range(1, 8):
        arrived = turn > 3
        if mode == "before":
            tools = with_connector_text(GOOGLE_TOOLS, JOBS_NEW) if arrived else with_connector_text(BASE_TOOLS, JOBS)
            system_msg = sysmsg("old", HINT if arrived else "", "")
        else:
            tools = BASE_TOOLS  # frozen at turn 1, sorted by name; the connector lines are frozen with it
            system_msg = sysmsg("new", "", JOBS)
        req = [system_msg] + history(turn - 1) + [{"role": "user", "content": f"Turn {turn}: read page {turn}."}]
        r, _ = chat(req, tools, max_tokens=1)
        rows.append({"turn": turn, "connector_arrived": arrived, "prompt_n": r["prompt_n"], "cache_n": r["cache_n"], "prompt_ms": r["prompt_ms"]})
        print(mode, rows[-1], flush=True)
    after = [x for x in rows if x["turn"] == 4][0]
    return {"mode": mode, "turn4_tokens_reread": after["prompt_n"], "turn4_seconds": round(after["prompt_ms"] / 1000, 2),
            "total_tokens_reread": sum(x["prompt_n"] for x in rows), "total_seconds": round(sum(x["prompt_ms"] for x in rows) / 1000, 1), "rows": rows}


results = {m: run(m) for m in ("before", "after")}
print(json.dumps({m: {k: v for k, v in r.items() if k != "rows"} for m, r in results.items()}))
json.dump(results, open(f"{os.environ['BENCH_OUT']}/result-{LABEL}.json", "w"), indent=1)
