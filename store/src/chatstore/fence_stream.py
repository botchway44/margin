"""Streamed output for the fenced shell (board C-166 S9, S10, docs/plans/shell-fence.md). `follow` reads a `Job` (fence_jobs.py) while it runs and yields its output as
`Chunk`s, then the `ShellResult` (the same cut output, exit code and `timed_out` as a plain run), or `Moved` when the command was moved to the background and the
caller's wait is over. Memory is flat: the job keeps only a bounded buffer, and a reader that falls behind it loses the middle of the output, which is
marked in the stream by a `gap_text` Chunk with the number of bytes skipped (C-291; the model's result is not changed by it). `stream_fenced` runs one command that way, unlisted."""

from __future__ import annotations

import codecs
import itertools
import threading
from collections.abc import Callable, Generator, Mapping
from dataclasses import dataclass

from .fence_jobs import Job
from .fence_run import ShellResult, run_fenced
from .fence_scope import FenceScope

POLL = 0.25  # seconds between looks at whether the reader has gone


@dataclass(frozen=True)
class Chunk:
    text: str


@dataclass(frozen=True)
class Moved:
    """The command now runs in the background as `job`; `output` is what it printed so far (cut)."""

    job: int
    output: str


def gap_text(skipped: int) -> str:
    """The words the page shows where `skipped` bytes of output were dropped because it read slower than the command printed."""
    unit = "byte" if skipped == 1 else "bytes"
    return f"\n[... {skipped} {unit} of output not shown: the command printed faster than the page could read ...]\n"


def follow(job: Job, gone: Callable[[], bool] = lambda: False) -> Generator[Chunk | ShellResult | Moved, None, None]:
    """Yield the job's output as it comes. When `gone()` says the reader left, a foreground job is stopped (a background one keeps running) and this returns."""
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    offset = 0
    while True:
        job.wait(offset, POLL)
        data, offset, skipped = job.read_bytes(offset)
        if skipped:  # the reader fell further behind than the ring holds: say how much it did not get, where it is missing
            if dangling := decoder.decode(b"", final=True):
                yield Chunk(dangling)  # a half character from before the gap can never be finished
            yield Chunk(gap_text(skipped))
        if data and (text := decoder.decode(data)):
            yield Chunk(text)
        if job.finished:
            if job.read_bytes(offset)[0]:
                continue  # the last bytes arrived with the end
            if tail := decoder.decode(b"", final=True):
                yield Chunk(tail)
            assert job.result is not None
            yield job.result
            return
        if job.background:
            yield Moved(job.id, job.cut_output())
            return
        if gone():
            job.stopped = True
            job.stop_event.set()
            return


_unlisted = itertools.count(-1, -1)  # ids of jobs that are not in the manager's list


def stream_fenced(command: str, scope: FenceScope, *, timeout: int = 120, env: Mapping[str, str] | None = None, sandbox_exec: str | None = None,
                  stop: threading.Event | None = None) -> Generator[Chunk | ShellResult, None, None]:
    """Run one command and yield its output while it runs, then the result. Setting `stop` (or closing this generator) kills the command's process group."""
    job = Job(next(_unlisted), "", command, str(scope.cwd), False)
    if stop is not None:
        job.stop_event = stop
    def work() -> None:
        try:
            result = run_fenced(command, scope, timeout=timeout, env=env, sandbox_exec=sandbox_exec, on_chunk=job.feed, stop=job.stop_event)
        except Exception as error:  # noqa: BLE001 - a worker that fails must still end its job, or the reader waits for ever
            result = ShellResult(None, f"The command was not run: the fence failed ({type(error).__name__}).", False, True, 0.0)
        job.finish(result)

    worker = threading.Thread(target=work, daemon=True)
    worker.start()
    try:
        for event in follow(job):
            if isinstance(event, Moved):
                continue
            yield event
    finally:
        job.stop_event.set()
