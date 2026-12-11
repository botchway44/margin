"""Streamed output for the fenced shell (board C-166 S9, docs/plans/shell-fence.md): `stream_fenced` runs a command through `run_fenced` and yields its
output while it runs, then the final `ShellResult` (the same cut output, exit code and `timed_out` as a plain run). Nothing here keeps the output: the
reader keeps only the head and tail (fence_run._Keeper), and a bounded queue makes a slow consumer slow the command instead of growing memory."""

from __future__ import annotations

import codecs
import queue
import threading
from collections.abc import Generator, Mapping
from dataclasses import dataclass

from .fence_run import ShellResult, run_fenced
from .fence_scope import FenceScope

QUEUE_PIECES = 32  # pieces of up to 64 KB waiting for the consumer


@dataclass(frozen=True)
class Chunk:
    text: str


def stream_fenced(command: str, scope: FenceScope, *, timeout: int = 120, env: Mapping[str, str] | None = None, sandbox_exec: str | None = None,
                  stop: threading.Event | None = None) -> Generator[Chunk | ShellResult, None, None]:
    """Yield `Chunk`s while the command runs and the `ShellResult` last. Setting `stop` (the caller stopped listening) kills the command's process group."""
    pieces: queue.Queue[Chunk | ShellResult] = queue.Queue(QUEUE_PIECES)
    halt = stop or threading.Event()
    gone = threading.Event()  # the consumer has stopped reading for good
    decoder = codecs.getincrementaldecoder("utf-8")("replace")  # a character split across two reads comes out whole

    def put(item: Chunk | ShellResult) -> None:
        while not halt.is_set():
            try:
                pieces.put(item, timeout=0.2)
                return
            except queue.Full:
                continue

    def on_chunk(data: bytes) -> None:
        if text := decoder.decode(data):
            put(Chunk(text))

    def work() -> None:
        result = run_fenced(command, scope, timeout=timeout, env=env, sandbox_exec=sandbox_exec, on_chunk=on_chunk, stop=halt)
        while not gone.is_set():  # the result must get through even after stop (the consumer still reads it); only a consumer that is gone ends this
            try:
                pieces.put(result, timeout=0.2)
                return
            except queue.Full:
                continue

    worker = threading.Thread(target=work, daemon=True)
    worker.start()
    try:
        while True:
            item = pieces.get()
            yield item
            if isinstance(item, ShellResult):
                return
    finally:
        gone.set()
        halt.set()  # a consumer that quit early (the page left) stops the command
