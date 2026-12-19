"""Is anything of a headless command still alive? A pipe nobody can fake (plan-cli-shell-tool S2, review blocker B1).

A fork-hopper that forks and exits again with no pause lives microseconds per incarnation, so no list of processes can name it. A pipe can: the store keeps the read end, the command's
shell is started holding the write end, and every process the command starts inherits that write end. When the last of them is gone the read end sees end-of-file. So `empty()`
answers "did every descendant end?" however fast they hopped, whatever they renamed themselves, whatever session they moved to. (A program that deliberately closes every file
descriptor, as daemonizing libraries do, escapes this check; `sweep_until_clear` and the process-group kill in fence_run.py are the other nets.)

A killer INSIDE the sandbox (`kill(-1)`) was tried and rejected: the profile's `(target same-sandbox)` is true of ANY sandboxed process (a differently sandboxed victim was killed from a headless
profile), so it would reach the owner's other sandboxed apps; `kill(-1)` also signals its sender; and a nested `sandbox-exec` is refused inside the fence.
"""

from __future__ import annotations

import os
import select
import time


class Liveness:
    """The pipe of one command: `pass_fds` goes to Popen, `started()` once the process exists, `empty()` to ask."""

    def __init__(self) -> None:
        self._read, self._write = os.pipe()
        self._open = {self._read, self._write}
        self._eof = False

    @property
    def pass_fds(self) -> tuple[int]:
        return (self._write,)

    def started(self) -> None:
        """The child has its copy: close the store's, so only the command's processes hold the write end."""
        self._close(self._write)

    def empty(self, wait: float = 0.0) -> bool:
        """True once no process holds the write end any more (end-of-file). Waits up to `wait` seconds."""
        if self._eof:
            return True
        end = time.monotonic() + wait
        while True:
            ready, _, _ = select.select([self._read], [], [], max(end - time.monotonic(), 0.0))
            if ready:
                try:
                    data = os.read(self._read, 64)
                except OSError:
                    data = b""
                if not data:
                    self._eof = True
                    return True
            if time.monotonic() >= end:
                return False

    def close(self) -> None:
        for fd in list(self._open):
            self._close(fd)

    def _close(self, fd: int) -> None:
        if fd in self._open:
            self._open.discard(fd)
            try:
                os.close(fd)
            except OSError:
                pass
