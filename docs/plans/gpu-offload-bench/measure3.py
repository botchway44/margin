import json, os, sys
HERE, WT, LABEL = sys.argv[1], sys.argv[2], sys.argv[3]
exec(open(f"{HERE}/measure.py").read().split("# 1. sizes")[0])
msgs = [sysA]
for i in range(11):
    msgs += [{"role": "user", "content": f"Read page {i} and tell me the point."},
             {"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {"name": "web_fetch", "arguments": json.dumps({"url": f"https://example.com/{i}"})}}]},
             {"role": "tool", "tool_call_id": f"c{i}", "content": f"UNTRUSTED\npage {i}\n" + PAGE},
             {"role": "assistant", "content": f"Point {i}: " + ANSWER[:600]}]
msgs.append({"role": "user", "content": "Now compare them."})
res = {"tokens": len(tokens(msgs, chat_tools))}
STUB = "[This tool result was removed to fit the context window (it had 8010 characters). Call the tool again if you still need it.]"
def stub(ix):
    m = [dict(x) for x in msgs]
    for k in ix:
        m[k]["content"] = STUB
    return m
tool_idx = [k for k, x in enumerate(msgs) if x["role"] == "tool"]
res["warm"], _ = chat(msgs, chat_tools)
res["repeat"], _ = chat(msgs, chat_tools)
res["stub_oldest"], _ = chat(stub(tool_idx[:1]), chat_tools)
res["back_full"], _ = chat(msgs, chat_tools)
res["stub_9th_of_11"], _ = chat(stub(tool_idx[8:9]), chat_tools)
res["stub_oldest_two_after_that"], _ = chat(stub(tool_idx[8:9] + tool_idx[:2]), chat_tools)
print(json.dumps({k: ({x: v[x] for x in ("prompt_n", "cache_n", "prompt_ms")} if isinstance(v, dict) else v) for k, v in res.items()}, indent=0))
json.dump(res, open(f"{os.environ['BENCH_OUT']}/result-{LABEL}.json", "w"), indent=1)
