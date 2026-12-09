"""Results on disk (one JSON line per run) and the tables made from them. Answers are stored, not outcomes, so a change to the
scoring rescoring every old run."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from . import scoring
from .scoring import Trace, median, summarise_runs
from .world import KINDS, build

KIND_SHORT = {"user": "user", "tool": "tool", "superseded": "corrected", "preference": "pref"}


def trace_record(t: Trace) -> dict:
    return {"id": t.item.id, "answer": t.answer, "tools": list(t.tool_names), "rounds": t.rounds, "prompt": t.prompt_tokens, "completion": t.completion_tokens}


def append(path: Path, record: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as out:
        out.write(json.dumps(record) + "\n")


def load(path: Path, model: str | None = None) -> list[dict]:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()] if path.exists() else []
    return [r for r in rows if model is None or r.get("model") == model]


def done_keys(rows: list[dict]) -> set[tuple[str, int, int, str, int]]:
    return {(r["model"], r["seed"], r["repeat"], r["arm"], r["n"]) for r in rows if r.get("type") == "arm"}


def traces_of(row: dict) -> list[Trace]:
    items = {i.id: i for i in build(row["seed"], row["segments"]).items}
    return [Trace(items[r["id"]], r["answer"], tuple(r["tools"]), r["rounds"], r["prompt"], r["completion"]) for r in row["traces"]]


def tables(rows: list[dict]) -> str:
    arms: dict[tuple[str, int], list[dict]] = defaultdict(list)
    for r in rows:
        if r.get("type") == "arm":
            arms[(r["arm"], r["n"])].append(r)
    out = ["| arm | N | runs | recovered /10 (min-max over runs) | user | tool | corrected | pref | wrong | unknown | hops med (max) | tokens/question | frame tokens |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for (arm, n), group in sorted(arms.items()):
        s = summarise_runs([traces_of(r) for r in group])
        per = {k: f"{s[f'recovered.{k}']:g}" for k in KINDS}
        out.append(f"| {arm} | {n} | {s['runs']:g} | {s['recovered']:g} ({min(scoring.counts(traces_of(r))['recovered'] for r in group)}-{max(scoring.counts(traces_of(r))['recovered'] for r in group)}) | {per['user']}/4 | {per['tool']}/3 | {per['superseded']}/2 | {per['preference']}/1 | "
                   f"{s['wrong']:g} | {s['unknown']:g} | {s['hops.median']:g} ({s['hops.max']:g}) | {s['tokens.median']:.0f} | {median([r['frame_tokens'] for r in group]):.0f} |")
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
