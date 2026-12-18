"""Results on disk (one JSON line per run) and the tables made from them. Answers are stored, not outcomes, so a change to the
scoring rescoring every old run."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from . import scoring
from .scoring import Trace, median, summarise_runs
from .world import KINDS
from .world_long import make_world

KIND_SHORT = {"user": "user", "tool": "tool", "superseded": "corrected", "preference": "pref", "action": "action"}


def trace_record(t: Trace) -> dict:
    return {"id": t.item.id, "answer": t.answer, "tools": list(t.tool_names), "rounds": t.rounds, "prompt": t.prompt_tokens, "completion": t.completion_tokens, "prompt1": t.first_prompt_tokens, "searches": t.search_calls, "search_hits": t.search_hits}


def append(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as out:
        out.write(json.dumps(record) + "\n")


def load(path: Path, model: str | None = None) -> list[dict]:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()] if path.exists() else []
    return [r for r in rows if model is None or r.get("model") == model]


def load_all(work: Path, model: str | None = None) -> list[dict]:
    """results.jsonl and every results-shard*.jsonl of a work folder (the shards are what two parallel processes wrote)."""
    return [row for path in sorted(work.glob("results*.jsonl")) for row in load(path, model)]


def done_keys(rows: list[dict]) -> set[tuple[str, int, int, str, int]]:
    return {(r["model"], r["seed"], r["repeat"], r["arm"], r["n"]) for r in rows if r.get("type") == "arm"}


def traces_of(row: dict) -> list[Trace]:
    items = {i.id: i for i in make_world(row["seed"], row.get("window", 0), row.get("fill", 0.0), row["segments"]).items}
    return [Trace(items[r["id"]], r["answer"], tuple(r["tools"]), r["rounds"], r["prompt"], r["completion"], r.get("prompt1", 0), r.get("searches", 0), r.get("search_hits", 0)) for r in row["traces"]]


def tables(rows: list[dict]) -> str:
    arms: dict[tuple[str, int], list[dict]] = defaultdict(list)
    for r in rows:
        if r.get("type") == "arm":
            arms[(r["arm"], r["n"])].append(r)
    window = next((r.get("window", 0) for r in rows if r.get("type") == "arm"), 0)
    head = ["arm", "N", "runs", "recovered (min-max over runs)", "asked", *KIND_SHORT.values(), "wrong", "unknown", "no answer", "copied filler", "hops med (max)", "search calls (with the answer)", "tokens/question", "frame tokens"]
    out = ["| " + " | ".join(head + (["window used"] if window else [])) + " |", "|" + "---|" * (len(head) + (1 if window else 0))]
    for (arm, n), group in sorted(arms.items()):
        runs = [traces_of(r) for r in group]
        s = summarise_runs(runs)
        asked = len(runs[0])
        per = [f"{s[f'recovered.{k}']:g}/{sum(1 for t in runs[0] if t.item.kind == k)}" for k in KINDS]
        recovered = [scoring.counts(run)["recovered"] for run in runs]
        empty = median([sum(1 for t in run if not t.answer.strip()) for run in runs])
        copied = median([sum(1 for t in run if scoring.copies_filler(t.answer)) for run in runs])
        used = [t.first_prompt_tokens for run in runs for t in run[:1] if t.first_prompt_tokens]
        cells = [arm, str(n), f"{s['runs']:g}", f"{s['recovered']:g} ({min(recovered)}-{max(recovered)})", str(asked), *per, f"{s['wrong']:g}", f"{s['unknown']:g}", f"{empty:g}", f"{copied:g}",
                 f"{s['hops.median']:g} ({s['hops.max']:g})", f"{s['search.calls'] / len(runs):g} ({s['search.hits'] / len(runs):g})", f"{s['tokens.median']:.0f}", f"{median([r['frame_tokens'] for r in group]):.0f}"]
        out.append("| " + " | ".join(cells + ([f"{median(used) / window:.0%}" if used else "-"] if window else [])) + " |")
    rereads: dict[int, list[dict]] = defaultdict(list)
    for r in rows:
        if r.get("type") == "reread":
            rereads[r["n"]].append(r)
    if rereads:
        out += ["", "| compaction N | runs | prompt tokens | re-encoded, pre-encode skipped | re-encoded, pre-encode done | pre-encode itself encoded | next send ms, skipped | next send ms, done |", "|---|---|---|---|---|---|---|---|"]
        for n, group in sorted(rereads.items()):
            m = lambda key: f"{median([g[key] for g in group]):.0f}"  # noqa: E731
            out.append(f"| {n} | {len(group)} | {m('question_prompt_tokens')} | {m('skipped_encoded')} | {m('done_encoded')} | {m('preencode_encoded')} | {m('skipped_ms')} | {m('done_ms')} |")
    return "\n".join(out)


def questions(rows: list[dict]) -> str:
    """Per question and arm: how often each outcome (recovered / wrong / unknown) over every run and every N it was asked, with the
    median tool calls of that question (arm A0). The medians of a run hide which questions fail; this shows it."""
    seen: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(lambda: [0, 0, 0]))
    kinds: dict[str, str] = {}
    calls: dict[str, list[int]] = defaultdict(list)
    arms: set[str] = set()
    for r in rows:
        if r.get("type") != "arm":
            continue
        arms.add(r["arm"])
        for t in traces_of(r):
            seen[t.item.id][r["arm"]][scoring.OUTCOMES.index(t.outcome)] += 1
            kinds[t.item.id] = t.item.kind
            if r["arm"] == "A0":
                calls[t.item.id].append(t.calls)
    names = sorted(arms)
    out = ["| question | " + " | ".join(names) + " | A0 tool calls (median) |", "|---|" + "---|" * (len(names) + 1)]
    for item_id in seen:
        cells = [" / ".join(str(v) for v in seen[item_id][a]) if a in seen[item_id] else "-" for a in names]
        out.append(f"| {item_id} ({KIND_SHORT[kinds[item_id]]}) | " + " | ".join(cells) + f" | {median(calls[item_id]):g} |")
    return "\n".join(out)
