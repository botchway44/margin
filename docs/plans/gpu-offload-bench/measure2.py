import json, os, sys
sys.argv = [sys.argv[0], sys.argv[1], sys.argv[2]] + sys.argv[3:]
HERE, WT, LABEL = sys.argv[1], sys.argv[2], sys.argv[3]
src = open(f"{HERE}/measure.py").read().split("# 1. sizes")[0]
exec(src)
res = {}
def tok_think(msgs, think):
    p = post("/apply-template", {"messages": msgs, "tools": chat_tools, "chat_template_kwargs": {"enable_thinking": think}})["prompt"]
    return post("/tokenize", {"content": p, "add_special": False})["tokens"]
if LABEL.startswith("base2"):
    a, b = tok_think(turn2, False), tok_think(turn2, True)
    res["think_toggle_common"] = {"common": common(a, b), "len": len(b)}
    p_off = post("/apply-template", {"messages": turn2, "tools": chat_tools, "chat_template_kwargs": {"enable_thinking": False}})["prompt"]
    p_on = post("/apply-template", {"messages": turn2, "tools": chat_tools, "chat_template_kwargs": {"enable_thinking": True}})["prompt"]
    i = next((k for k, (x, y) in enumerate(zip(p_off, p_on)) if x != y), None)
    res["think_toggle_first_diff_char"] = i
    res["think_toggle_context"] = [p_off[max(0, (i or 0) - 60):(i or 0) + 60], p_on[max(0, (i or 0) - 60):(i or 0) + 60]]
    # same thinking setting, warm:
    chat(turn2, chat_tools, think=True); res["think_on_turn2_repeat"], _ = chat(turn2, chat_tools, think=True)
    res["regenerate_same_prompt"], _ = chat(turn2, chat_tools, think=True)
    edited = [sysA, U1, A1, T1, A2, {"role": "user", "content": "Actually, what is the second point?"}]
    res["edit_last_user_msg"], _ = chat(edited, chat_tools, think=True)
    early = [sysA, {"role": "user", "content": "Read https://example.com/other and tell me the main point."}, A1, T1, A2, U2]
    res["edit_first_user_msg"], _ = chat(early, chat_tools, think=True)
    stub = [sysA, U1, A1, {"role": "tool", "tool_call_id": "c1", "content": "[This tool result was removed to fit the context window (it had 8010 characters). Call the tool again if you still need it.]"}, A2, U2]
    res["fit_to_context_stub_old_tool_result"], _ = chat(stub, chat_tools, think=True)
    res["after_stub_back_to_full"], _ = chat(turn2, chat_tools, think=True)
else:
    # settings benchmark: cold 10k prompt, then a 400-token answer on a warm prefix
    res["cold_prompt"], _ = chat(turn1, chat_tools)
    res["warm_turn2"], _ = chat(turn2, chat_tools)
    res["title_between"], _ = chat([{"role": "user", "content": "Write a 5-word title for: " + U1["content"]}], max_tokens=16)
    res["turn2_after_title"], _ = chat(turn2, chat_tools)
    res["gen_400"], _ = chat([sysA, {"role": "user", "content": "Explain KV caching in 300 words."}], chat_tools, max_tokens=400)
json.dump(res, open(f"{os.environ['BENCH_OUT']}/result-{LABEL}.json", "w"), indent=1)
print(json.dumps(res, indent=1))
