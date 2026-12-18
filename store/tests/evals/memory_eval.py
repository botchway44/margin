"""Measurement, not a test (not run by pytest): how much of a long chat does the model recover after 1 to 4 compactions?

    cd store && uv run python tests/evals/memory_eval.py --work <folder> --summary-model <gemma.gguf> --chat-model <qwen.gguf>
    cd store && uv run python tests/evals/memory_eval.py --work <folder> --report --model-label qwen3.5-9b

Section 12 of docs/plans/memory-v2.md. Stage 1 starts the small summary model on a free port, writes the summaries of every
seed and repeat to <work>/summaries/, and stops it. Stage 2 starts the chat model on another free port (one model at a time),
answers the ten questions per arm and N, and appends one line per run to <work>/results.jsonl (a rerun skips what is done; with --shard i/k each process writes results-shard<i>.jsonl and --report reads them all).
Wrap the whole command in `~/.margin-tools/heavy.sh`. Never uses ports 8123 or 8124.

`--arm-w` (with `--chat-model`, no summary model) runs arm W of docs/plans/workspaces.md W3: no leak between workspaces (tests/evals/memeval/arm_w.py). Plant, scoring and arms: tests/evals/memeval/.

The harder chat (harness v2, plan section 12.0): add `--window 16384` (`--window 32768` for the real model's window) and the chat is grown
to `--fill` (default 0.84) of that window with filler tool steps, items in every stretch and distractors; compactions fire by the real
70% rule. Both stages then use that window as `-c`. Without `--window` the small first chat runs, as in the 2026-12-09 baseline.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "helpers"))  # run by path: the helpers folder is not on the path yet (pytest gets it from pyproject.toml)

from repo_paths import SRC  # noqa: E402

sys.path.insert(0, str(SRC))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from memeval import report, runner  # noqa: E402
from memeval.arms import ARMS, unavailable  # noqa: E402
from memeval.model import Server  # noqa: E402
from memeval.world_long import make_world  # noqa: E402

SEEDS = (20261209, 20261210, 20261211)
SEGMENTS = 5  # four compactions need four folded segments and a last one that stays as written
CHAT_CONTEXT = 16384


def stage_one(args: argparse.Namespace) -> None:
    work = Path(args.work)
    with Server(Path(args.summary_model), args.window or 8192, log=work / "summary-server.log") as server:  # a stretch of the long chat is up to 70% of the window
        for seed in SEEDS[: args.seeds]:
            for repeat in range(args.repeats):
                world = make_world(seed, args.window, args.fill, SEGMENTS)
                summaries = runner.stage1(world, server.url, work / "summaries" / f"seed{seed}-rep{repeat}.json")
                print(f"summaries seed {seed} repeat {repeat} done", flush=True)
                if "A3" in args.arms.split(","):  # the small model also writes the nodes of the summary tree (arm A3)
                    runner.stage1_nodes(world, summaries, server.url, work / "nodes" / f"seed{seed}-rep{repeat}.json")
                    print(f"nodes seed {seed} repeat {repeat} done", flush=True)


def stage_two(args: argparse.Namespace) -> None:
    work = Path(args.work)
    shard, shards = (int(x) for x in args.shard.split("/"))  # two processes may each take every other (repeat, seed) pair
    results = work / ("results.jsonl" if shards == 1 else f"results-shard{shard}.jsonl")  # one file each: two writers never share a file
    ns = [int(n) for n in args.ns.split(",")]
    arms = [ARMS[a] for a in args.arms.split(",") if a]  # --arms "" with --reread: the re-read pass alone
    for arm in arms:
        if (why := unavailable(arm)):
            print(f"skipping {arm.name}: {why}", flush=True)
    arms = [a for a in arms if unavailable(a) is None]
    with Server(Path(args.chat_model), args.window or CHAT_CONTEXT, log=work / f"chat-server-{args.model_label}-{shard}.log") as server:
        worlds = {seed: make_world(seed, args.window, args.fill, SEGMENTS) for seed in SEEDS[: args.seeds]}
        for index, (repeat, seed) in enumerate((r, s) for r in range(args.repeats) for s in worlds):  # repeat first, so a run cut short still holds every seed once
            if index % shards == shard:
                world = worlds[seed]
                summaries = runner.stage1(world, "", work / "summaries" / f"seed{seed}-rep{repeat}.json")  # present from stage 1: no server needed
                for arm in arms:
                    for n in ns:
                        if (args.model_label, seed, repeat, arm.name, n) in report.done_keys(report.load_all(work)):
                            continue
                        replies = runner.stage1_nodes(world, summaries, "", work / "nodes" / f"seed{seed}-rep{repeat}.json") if arm.tree and (work / "nodes" / f"seed{seed}-rep{repeat}.json").exists() else None
                        traces, frame_tokens, over = runner.run_arm(server.url, world, arm, n, summaries, seed + repeat, args.thinking, replies)
                        report.append(results, {"type": "arm", "model": args.model_label, "seed": seed, "repeat": repeat, "arm": arm.name, "n": n, "segments": SEGMENTS, "window": args.window, "fill": args.fill,
                                                "frame_tokens": frame_tokens, "notes_over_limit": over, "traces": [report.trace_record(t) for t in traces]})
                        print(f"{args.model_label} seed {seed} rep {repeat} {arm.name} N={n}: {sum(1 for t in traces if t.outcome == 'recovered')}/{len(traces)}", flush=True)
                if args.reread and repeat < args.reread_repeats:
                    for n in ns:
                        if any(r.get("type") == "reread" and (r["model"], r["seed"], r["repeat"], r["n"]) == (args.model_label, seed, repeat, n) for r in report.load_all(work)):
                            continue
                        report.append(results, {"type": "reread", "model": args.model_label, "seed": seed, "repeat": repeat, "window": args.window, **runner.measure_reread(server.url, world, n, summaries, args.thinking)})
                        print(f"reread seed {seed} rep {repeat} N={n} done", flush=True)


def stage_w(args: argparse.Namespace) -> None:
    """Arm W (docs/plans/workspaces.md W3): two projects with planted conflicting facts; a chat in one is asked about both. W0 (today's loader, simulated) and W1 (the new one)
    are each asked on a throwaway llama-server, seeds x repeats; one line per run goes to <work>/results-w.jsonl."""
    from memeval import arm_w, report

    work = Path(args.work)
    out = work / "results-w.jsonl"
    with Server(Path(args.chat_model), args.window or CHAT_CONTEXT, log=work / "chat-server-w.log") as server:
        for seed in SEEDS[: args.seeds]:
            for repeat in range(args.repeats):
                world = arm_w.make_world(work / "worlds" / f"seed{seed}-rep{repeat}", seed)
                for arm, legacy in (("W0", True), ("W1", False)):
                    runs = arm_w.run_arm_w(server.url, world, seed + repeat, legacy, args.thinking)
                    report.append(out, {"type": "arm_w", "model": args.model_label, "seed": seed, "repeat": repeat, "arm": arm, **arm_w.summarise(runs),
                                        "answers": [{"id": r.question.id, "answer": r.answer, "outcome": r.outcome} for r in runs]})
                    print(f"{args.model_label} seed {seed} rep {repeat} {arm}: {arm_w.summarise(runs)}", flush=True)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--work", required=True, help="folder for summaries, results and server logs (never ~/.margin)")
    p.add_argument("--summary-model", help="stage 1: the small summary model (gemma-4-E4B .gguf)")
    p.add_argument("--chat-model", help="stage 2: the chat model (Qwen3.5-9B .gguf)")
    p.add_argument("--model-label", default="chat", help="name stored with each result and used in the report")
    p.add_argument("--window", type=int, default=0, help="the long chat for this context window in tokens (16384, 32768); 0: the small first chat")
    p.add_argument("--fill", type=float, default=0.84, help="with --window: the share of the window the live context holds when the question comes")
    p.add_argument("--shard", default="0/1", help="i/k: this process takes every k-th (repeat, seed) pair, starting at i; each writes its own results file")
    p.add_argument("--seeds", type=int, default=3)
    p.add_argument("--repeats", type=int, default=3)
    p.add_argument("--ns", default="1,2,3,4", help="numbers of compactions")
    p.add_argument("--arms", default="A0,A1,A2", help="A0,A1,A2,A3 (A3 = the summary tree; stage 1 then also writes the nodes)")
    p.add_argument("--reread-repeats", type=int, default=3, help="with --reread: measure the re-read for the first this-many repeats of each seed (each takes about 6 minutes)")
    p.add_argument("--reread", action="store_true", help="also measure tokens re-encoded after a compaction (pre-encode done and skipped)")
    p.add_argument("--thinking", action="store_true", help="let the chat model think before answering (default: off, to keep a run short)")
    p.add_argument("--arm-w", action="store_true", help="run arm W (no leak between workspaces) with --chat-model instead of the long-chat arms")
    p.add_argument("--report", action="store_true", help="print the tables from <work>/results.jsonl and stop")
    p.add_argument("--questions", action="store_true", help="with --report: the per-question outcome counts instead of the per-arm tables")
    args = p.parse_args()
    live = (Path.home() / ".margin").resolve()
    if Path(args.work).resolve() == live or live in Path(args.work).resolve().parents:
        p.error("--work must not be inside ~/.margin (the live data folder)")
    if args.report:
        rows = report.load_all(Path(args.work), args.model_label if args.model_label != "chat" else None)
        print(report.questions(rows) if args.questions else report.tables(rows))
        return
    if args.arm_w:
        stage_w(args)
        return
    if args.summary_model:
        stage_one(args)
    if args.chat_model:
        stage_two(args)


if __name__ == "__main__":
    main()
