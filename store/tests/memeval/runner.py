"""The two stages (section 12): stage 1 writes the summaries with the small model and keeps them on disk; stage 2 answers the
questions with the chat model from the stored contexts, serving the notebook, file and search tools in process."""

from __future__ import annotations

import json
import tempfile
from dataclasses import dataclass
from pathlib import Path

from chatstore import digest
from chatstore.chatdirs import ChatDirs
from chatstore.episodes import save_episode
from chatstore.memory_tree import record_episode, upgrade
from chatstore.node_writer import NODE_MAX_TOKENS, NodeWriter
from chatstore.notebook import Notebook
from chatstore.summarize import SummaryTruncated, summarize

from . import tools
from .arms import ARMS, Arm
from .compaction import SYSTEM, build_context, raw_context, tokens_of, wire
from .model import ModelError, Reply, complete
from .scoring import Trace, holds_answer
from .world import Item, World

# the compaction prompt the UI sends (ui/lib/agent-core/src/constants/compaction.ts DEFAULT_PROMPT; a test compares them)
SUMMARY_PROMPT = (
    'Summarize this conversation so it can continue in a fresh context. Write plain prose addressed to the assistant that will resume. Rules: state only what the messages actually say. Never write that the user understood, ran, finished or agreed to something unless they said so in their own words; if it is not clear, write "not confirmed". Do not decide the next step yourself: the next step is only what the assistant last proposed, and it has NOT been accepted unless the user said so. Include: (1) the goal, and how the user wants things explained, in their own words where possible; (2) the order of the stages, lessons or steps that were planned, saying which one the user is on NOW and which are not started; (3) what has been covered, keeping names, terms and key numbers specific; (4) where it stopped: quote the user\'s last message and the assistant\'s last question or instruction; (5) anything the user said they did not understand. If the conversation starts with an earlier summary, keep every concrete fact, name, number, rule and decision from it and add the new material: never shrink it into general statements. If notes at the top of the conversation (rules, progress) disagree with the chat, say so instead of choosing. Aim for 300 to 600 words. Return ONLY the summary, nothing else.'
)
MAX_ROUNDS = 6
SUMMARY_TRIES = 3  # the small model sometimes runs on to its token limit (seen at seed 20261209, repeat 2): a new try, counted in the file
CONV = "eval"


def stage1(world: World, summary_url: str, path: Path) -> list[str]:
    """One summary per segment (append mode: each compaction summarizes only the new part). Saved at `path`, reused if present."""
    if path.exists():
        saved = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(saved, dict) and isinstance(saved.get("summaries"), list) and len(saved["summaries"]) >= len(world.segments) - 1:
            return [str(s) for s in saved["summaries"]]
    summaries: list[str] = []
    wall: list[int] = []
    retries: list[int] = []
    model = ""
    for start, end in world.segments[:-1]:  # N compactions need N summaries; the last segment is never folded
        for attempt in range(SUMMARY_TRIES):
            try:
                reply = summarize(summary_url, world.messages[start:end], SUMMARY_PROMPT)
                break
            except SummaryTruncated:
                if attempt == SUMMARY_TRIES - 1:
                    raise
        summaries.append(reply.text)
        wall.append(reply.wall_ms)
        retries.append(attempt)
        model = reply.model
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"seed": world.seed, "model": model, "wall_ms": wall, "retries": retries, "summaries": summaries}, indent=1), encoding="utf-8")
    return summaries


def stage1_nodes(world: World, summaries: list[str], summary_url: str, path: Path) -> dict[str, str]:
    """The small model's reply for the node of each compaction (4 of them), saved at `path` and reused if present: stage 2 needs no summary model.
    The node of compaction k is made exactly as the store makes it (code first, then the writer reads the transcript and the ledger lines)."""
    if path.exists():
        saved = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(saved, dict) and len(saved.get("replies", {})) >= len(world.segments) - 1:
            return {str(k): str(v) for k, v in saved["replies"].items()}
    replies: dict[str, str] = {}
    for k in range(1, len(world.segments)):
        with tempfile.TemporaryDirectory(prefix="memeval-nodes-") as base:
            dirs = ChatDirs.at(Path(base))
            digest.configure(digest.OutputStore(Path(base) / "outputs"))
            start, end = world.segments[k - 1]
            save_episode(dirs, CONV, k, world.messages[start:end], summaries[k - 1], title="eval chat")
            record_episode(dirs, CONV, k, world.messages[start:end], summaries[k - 1])

            def write(messages: list[dict], instruction: str, k: int = k) -> str:
                replies[str(k)] = summarize(summary_url, messages, instruction, max_tokens=NODE_MAX_TOKENS).text
                return replies[str(k)]

            upgrade(dirs, CONV, k, NodeWriter(write, "gemma", 60_000))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"replies": replies}, indent=1), encoding="utf-8")
    return replies


@dataclass(frozen=True)
class Setup:
    """One chat after n compactions, on disk like the app keeps it: notebook pages and episode files, in a throwaway folder."""
    toolbox: tools.ToolBox
    episodes: Path
    ledger: str  # the ledger tail `save_episode` returned for the last compaction (earlier compactions' lines before it)
    manifest: str = ""  # the summary tree's manifest after the last compaction (only when the setup was made with `tree`)


def make_setup(base: Path, world: World, n: int, summaries: list[str], tree: bool = False, node_replies: dict[str, str] | None = None) -> Setup:
    region = world.messages[: world.live_end(n)]  # the notebook holds the live messages too (the app writes it as the chat goes)
    dirs = ChatDirs.at(base)  # the folder layout of memory v2 slice 3a: chats/<chat>/{notebook,episodes}
    notebook = Notebook(dirs)
    for i in range(0, len(region), 100):  # a sync takes at most 200 messages
        notebook.sync(CONV, region[i:i + 100])
    digest.configure(digest.OutputStore(base / "outputs"))  # saved tool output goes into the throwaway folder, never ~/.margin
    ledger = manifest = ""
    for k in range(1, n + 1):
        start, end = world.segments[k - 1]
        ledger = save_episode(dirs, CONV, k, world.messages[start:end], summaries[k - 1], title="eval chat").get("ledger", "")
        if tree:  # the node of this compaction, the way the store makes it; the writer's reply is the one stage 1 saved (none: the code-made node)
            manifest = record_episode(dirs, CONV, k, world.messages[start:end], summaries[k - 1])["manifest"]
            if node_replies and str(k) in node_replies:
                upgrade(dirs, CONV, k, NodeWriter(lambda _m, _i, k=k: node_replies[str(k)], "gemma", 60_000))
    if tree and node_replies:
        from chatstore.memory_tree import ensure

        manifest = ensure(dirs, CONV)["manifest"]  # the titles the writer made are in the manifest
    limit = world.window // 6 if world.window else tools.OUTPUT_MAX  # characters of one tool result: about 1.2k tokens at 16k, so a tool round fits the window
    return Setup(tools.ToolBox(notebook, CONV, dirs.episodes(CONV), {"other-1": "an unrelated chat about gardening and tomatoes"}, budget=tree, max_output=limit), dirs.episodes(CONV), ledger, manifest)


def ask(url: str, context: list[dict], toolbox: tools.ToolBox, item: Item, seed: int | None = None, thinking: bool = False) -> Trace:
    """One question, asked on its own against the stored context; the tool loop runs until an answer (the last round has no tools)."""
    messages = [*context, {"role": "user", "content": item.question}]
    toolbox.begin_question()
    names: list[str] = []
    searches = hits = 0
    prompt = completion = rounds = first = 0
    answer = ""
    for turn in range(MAX_ROUNDS + 1):
        try:
            reply = complete(url, messages, tools.DEFINITIONS if turn < MAX_ROUNDS else None, seed=seed, thinking=thinking)
        except ModelError:
            break  # an overflowing or refused request: no answer
        prompt, completion = prompt + reply.prompt_tokens, completion + reply.completion_tokens
        first = first or reply.prompt_tokens
        if not reply.tool_calls:
            answer = reply.text
            break
        rounds += 1
        messages.append({"role": "assistant", "content": reply.text, "tool_calls": [{"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}} for c in reply.tool_calls]})
        for call in reply.tool_calls:
            names.append(call.name)
            result = toolbox.run(call.name, call.arguments)
            if call.name == "notebook_search":
                searches += 1
                hits += holds_answer(item, result)
            messages.append({"role": "tool", "tool_call_id": call.id, "content": result})
    return Trace(item, answer, tuple(names), rounds, prompt, completion, first, searches, hits)


def run_arm(url: str, world: World, arm: Arm, n: int, summaries: list[str], seed: int | None = None, thinking: bool = False,
            node_replies: dict[str, str] | None = None) -> tuple[list[Trace], int, bool]:
    """All ten questions after n compactions. Returns the traces, the frame size in tokens and whether the notes passed the limit."""
    with tempfile.TemporaryDirectory(prefix="memeval-") as base:
        setup = make_setup(Path(base), world, n, summaries, arm.tree, node_replies)
        ctx = build_context(world, n, summaries, arm, setup.episodes, setup.ledger, setup.manifest)
        return [ask(url, ctx.messages, setup.toolbox, item, seed, thinking) for item in world.asked(n)], ctx.frame_tokens, ctx.notes_over_limit


def chat_before(world: World, n: int, summaries: list[str], episodes: Path) -> list[dict]:
    """The request as it stood just before compaction n (the server's cache holds this). The first chat: the chat so far, cut on the
    left to 9,000 tokens. A long chat: the previous compaction's context plus everything said since, as the app would have sent it."""
    if not world.window:
        system = build_context(world, n, summaries, ARMS["A0"], episodes).messages[0]
        return [system, *raw_context(world, n)]
    end = world.segments[n - 1][1]
    if n == 1:
        return [{"role": "system", "content": SYSTEM}, *(wire(m) for m in world.messages[:end])]
    return build_context(world, n - 1, summaries, ARMS["A0"], episodes, live_end=end).messages


def measure_reread(url: str, world: World, n: int, summaries: list[str], thinking: bool = False) -> dict[str, int]:
    """Tokens the server encodes for the first request after compaction n (C-131), with the pre-encode skipped and done.

    The cache first holds the chat as it was before the compaction. Skipped: the next send is the question on the new context.
    Done: the new context (framed summary + kept steps, no question) was sent first, as `triggerCompactionPreEncode` does."""
    with tempfile.TemporaryDirectory(prefix="memeval-") as base:
        setup = make_setup(Path(base), world, n, summaries)
        ctx = build_context(world, n, summaries, ARMS["A0"], setup.episodes, live_end=world.segments[n - 1][1])  # right after the compaction: no live messages yet
        question = [*ctx.messages, {"role": "user", "content": world.asked(n)[0].question}]
        before = chat_before(world, n, summaries, setup.episodes)

        def encoded(messages: list[dict]) -> Reply:
            return complete(url, messages, tools.DEFINITIONS, max_tokens=1, thinking=thinking)

        encoded(before)
        skipped = encoded(question)
        encoded(before)
        pre = encoded(ctx.messages)
        done = encoded(question)
        return {"n": n, "before_tokens": tokens_of(json.dumps(before)), "question_prompt_tokens": skipped.prompt_tokens,
                "skipped_encoded": skipped.prompt_n, "preencode_encoded": pre.prompt_n, "done_encoded": done.prompt_n,
                "skipped_ms": skipped.wall_ms, "done_ms": done.wall_ms}
