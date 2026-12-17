"""Background commands for the fenced shell (board C-166 S10, docs/plans/shell-fence.md). A `Job` is one command run by `run_fenced` (so always in the fence, in
its own scratch folder, killed as a process group) with its output kept in a bounded buffer that is read by offset. A job belongs to the conversation that started
it: every lookup names the conversation, and another conversation's lookup finds nothing. `JOBS` is the store's one manager; the store stops every job on exit."""

from __future__ import annotations

import itertools
import threading
import time
from collections.abc import Callable, Mapping

from .fence_run import ShellResult, run_fenced
from .fence_scope import FenceScope
from .sandbox import cut_output
from .shell_limits import STANDARD, ShellLimits

# The standard numbers (shell_limits.py has them, and the larger table "Let commands run longer and in parallel" switches to; each job and each start uses the table of its own scope)
RING_BYTES = STANDARD.ring_bytes  # what a job keeps of its output: the end of it
MAX_RUNNING = STANDARD.max_running  # commands running at once in the whole store
PER_CONVERSATION = STANDARD.per_conversation
KEEP_FINISHED = STANDARD.keep_finished  # seconds a finished job can still be read
MAX_FINISHED = STANDARD.max_finished  # finished jobs kept at once in the whole store (oldest dropped first)
MAX_FINISHED_BYTES = STANDARD.max_finished_bytes  # what all finished jobs together may keep of their output


def _whole(data: bytes) -> bytes:
    """`data` without a half character at the end (its other half is not here yet)."""
    for back in range(1, min(4, len(data)) + 1):
        byte = data[-back]
        if byte & 0xC0 == 0x80:
            continue
        need = 1 if byte < 0xC0 else 2 if byte < 0xE0 else 3 if byte < 0xF0 else 4
        return data[:-back] if back < need else data
    return data


class Job:
    def __init__(self, job_id: int, conv: str, command: str, cwd: str, background: bool, clock: Callable[[], float] = time.monotonic, limits: ShellLimits = STANDARD) -> None:
        self._clock = clock
        self._ring_bytes, self._keep_finished = limits.ring_bytes, limits.keep_finished
        self.id, self.conv, self.command, self.cwd = job_id, conv, command, cwd
        self.started_at = time.time()
        self.background = background
        self.stop_event = threading.Event()
        self.longer = threading.Event()
        self.stopped = False  # the person (or the store's exit) stopped it, as opposed to it ending
        self.result: ShellResult | None = None
        self._cond = threading.Condition()
        self._ring = bytearray()
        self._base = 0  # the offset of _ring[0]
        self._finished_at = 0.0

    @property
    def finished(self) -> bool:
        return self.result is not None

    @property
    def status(self) -> str:
        return "running" if not self.finished else "stopped" if self.stopped else "exited"

    @property
    def size(self) -> int:
        """Bytes of output this job holds."""
        with self._cond:
            return len(self._ring)

    @property
    def offset(self) -> int:
        with self._cond:
            return self._base + len(self._ring)

    def feed(self, chunk: bytes) -> None:
        with self._cond:
            self._ring += chunk
            if len(self._ring) > self._ring_bytes:
                drop = len(self._ring) - self._ring_bytes
                del self._ring[:drop]
                self._base += drop
            self._cond.notify_all()

    def finish(self, result: ShellResult) -> None:
        with self._cond:
            self.result = result
            self._finished_at = self._clock()
            self._cond.notify_all()

    def read_bytes(self, start: int) -> tuple[bytes, int, int]:
        """(bytes from `start`, the offset after them, how many bytes were dropped before them). A half character at either end is left out until it is whole."""
        with self._cond:
            begin = max(start, self._base)
            data = bytes(self._ring[begin - self._base :])
            skipped = begin - start
            if skipped:
                lead = len(data) - len(data.lstrip(bytes(range(0x80, 0xC0))))  # the rest of a character cut by the buffer's start
                data, begin, skipped = data[lead:], begin + lead, skipped + lead
            if not self.finished:
                data = _whole(data)
            return data, begin + len(data), skipped

    def read(self, start: int) -> tuple[str, int, int]:
        data, nxt, skipped = self.read_bytes(start)
        return data.decode("utf-8", "replace"), nxt, skipped

    def wait(self, start: int, seconds: float) -> None:
        """Block until there is output past `start`, the job has ended, or `seconds` passed."""
        with self._cond:
            self._cond.wait_for(lambda: self._base + len(self._ring) > start or self.finished, seconds)

    def cut_output(self) -> str:
        return cut_output(self.read(0)[0])

    def expired(self) -> bool:
        return self.finished and self._clock() - self._finished_at > self._keep_finished


class JobManager:
    def __init__(self, max_running: int = MAX_RUNNING, per_conversation: int = PER_CONVERSATION, *, max_finished: int = MAX_FINISHED,
                 max_finished_bytes: int = MAX_FINISHED_BYTES, clock: Callable[[], float] = time.monotonic) -> None:
        self._max, self._per = max_running, per_conversation
        self._max_finished, self._max_finished_bytes, self._clock = max_finished, max_finished_bytes, clock
        self._base_caps = (max_running, per_conversation, max_finished, max_finished_bytes)  # what this manager was made with: the standard table's caps
        self._lock = threading.Lock()
        self._jobs: dict[int, Job] = {}
        self._ids = itertools.count(1)
        self._threads: list[threading.Thread] = []

    def _sweep(self) -> None:
        """Drop finished jobs that expired, then the oldest finished ones while there are too many or they hold too many bytes. A running job is never dropped."""
        for job_id in [i for i, job in self._jobs.items() if job.expired()]:
            del self._jobs[job_id]
        finished = sorted((job for job in self._jobs.values() if job.finished), key=lambda job: job._finished_at)
        total = sum(job.size for job in finished)
        while finished and (len(finished) > self._max_finished or total > self._max_finished_bytes):
            oldest = finished.pop(0)
            total -= oldest.size
            del self._jobs[oldest.id]
        self._threads = [t for t in self._threads if t.is_alive()]

    def start(self, conv: str, command: str, scope: FenceScope, *, timeout: int, background: bool, env: Mapping[str, str] | None = None,
              sandbox_exec: str | None = None) -> Job | None:
        """Start `command` in the fence and return at once; None when a cap is reached. It runs only through `run_fenced`: there is no other way to start a job.
        The caps and the output limits are those of `scope.own_mac` ("run longer" or not), read now; a start that finds the settings changed uses the new table, jobs already running keep theirs.
        A manager made with its own numbers (tests) keeps them while the scope does not ask for the longer table."""
        limits = scope.own_mac.limits()
        with self._lock:
            caps = (limits.max_running, limits.per_conversation, limits.max_finished, limits.max_finished_bytes) if scope.own_mac.shell_long_runs else self._base_caps
            self._max, self._per, self._max_finished, self._max_finished_bytes = caps
            self._sweep()
            live = [job for job in self._jobs.values() if not job.finished]
            if len(live) >= self._max or sum(job.conv == conv for job in live) >= self._per:
                return None
            job = Job(next(self._ids), conv, command, str(scope.cwd), background, self._clock, limits)
            self._jobs[job.id] = job

            def work() -> None:
                try:
                    result = run_fenced(command, scope, timeout=timeout, env=env, sandbox_exec=sandbox_exec, on_chunk=job.feed, stop=job.stop_event, longer=job.longer,
                                       background_seconds=limits.background_seconds)
                except Exception as error:  # noqa: BLE001 - a worker that fails must still end its job, or every reader waits for ever
                    result = ShellResult(None, f"The command was not run: the fence failed ({type(error).__name__}).", False, True, 0.0)
                job.finish(result)
                with self._lock:
                    self._sweep()  # a finished job is cleaned up when it ends, not only when someone asks

            thread = threading.Thread(target=work, daemon=True)
            self._threads.append(thread)
            thread.start()
            return job

    def get(self, conv: str, job_id: int) -> Job | None:
        with self._lock:
            self._sweep()
            job = self._jobs.get(job_id)
            return job if job is not None and job.conv == conv else None

    def running(self, conv: str) -> list[Job]:
        """The background jobs of `conv` that are still running, the newest first."""
        with self._lock:
            self._sweep()
            return sorted((j for j in self._jobs.values() if j.conv == conv and j.background and not j.finished), key=lambda j: -j.id)

    def stop(self, conv: str, job_id: int) -> bool:
        job = self.get(conv, job_id)
        if job is None:
            return False
        if not job.finished:
            job.stopped = True
            job.stop_event.set()
        return True

    def detach(self, conv: str, job_id: int) -> bool:
        """Move a running foreground job to the background: it is listed, and the time limit of its call no longer applies."""
        job = self.get(conv, job_id)
        if job is None or job.finished:
            return False
        job.background = True
        job.longer.set()
        return True

    def stop_all(self) -> None:
        """What runs when the store exits: kill every job's process group and wait for the scratch folders to go."""
        with self._lock:
            jobs, threads = list(self._jobs.values()), list(self._threads)
        for job in jobs:
            job.stopped = True
            job.stop_event.set()
        for thread in threads:
            thread.join(8)


JOBS = JobManager()
