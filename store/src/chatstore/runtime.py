"""The container runtime: which engine the sandbox and the hidden browser use, whether it is safe, and how to get one.

    find (runtime_find)  ->  self-test (runtime_selftest)  ->  use
                 no engine?  ->  guided install of Margin's own (runtime_lima), only after the person agrees

States shown to the person (status()["state"]):
  ready            an engine passed the self-test (a stopped managed engine still counts: it starts when needed)
  starting         looking for an engine, or testing one
  failed-selftest  an engine was found but it is not safe; the reason is in `message`
  installing       Margin's own engine is being downloaded and set up; `progress` says how far
  needs-install    nothing usable is running and Margin can install its own
  not-found        nothing usable and Margin cannot install its own on this Mac
Install and remove need `confirm=True`: the person's explicit yes. Results of the self-test are remembered per engine.
"""

from __future__ import annotations

import json
import platform
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .runtime_download import DownloadError
from .runtime_find import Engine, find_engines, known_clients, known_sockets, pick
from .runtime_lima import PINNED, Lima, LimaError, Manifest
from .runtime_selftest import SelfTest, run_selftest


class ConsentRequired(Exception):
    """An install or a removal was asked for without the person's yes."""


class RuntimeNotReady(Exception):
    """No safe engine is available. The text says what to do, in plain words."""


def _supported() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


class Runtime:
    def __init__(
        self,
        home: Path,
        work_dir: Path,
        manifest: Manifest = PINNED,
        search_path: str | None = None,
        known: list[tuple[str, Path]] | None = None,
        supported: bool | None = None,
    ) -> None:
        self.home = home
        self.work_dir = work_dir
        self.share_dir = home / "share"
        self.manifest = manifest
        self.search_path = search_path
        self.known = known
        self.supported = _supported() if supported is None else supported
        self.lima = Lima(home, work_dir, manifest)
        self.on_change: Callable[[], None] = lambda: None
        self._cache_path = home / "selftest.json"
        self._lock = threading.RLock()
        self._thread: threading.Thread | None = None
        self._found: list[Engine] = []
        self._detected = False
        self._busy = ""  # what the background worker is doing: "", "checking", "installing"
        self._progress: dict[str, object] | None = None
        self._error: str | None = None
        self._results: dict[str, SelfTest] = {}

    # -- remembered self-tests -----------------------------------------------------------------------
    def _load(self, key: str) -> SelfTest | None:
        if key in self._results:
            return self._results[key]
        try:
            raw = json.loads(self._cache_path.read_text(encoding="utf-8")).get(key)
        except (OSError, json.JSONDecodeError):
            return None
        if not isinstance(raw, dict):
            return None
        from .runtime_selftest import Check

        result = SelfTest(bool(raw.get("passed")), str(raw.get("message", "")), [Check(str(c["name"]), bool(c["ok"]), str(c.get("note", ""))) for c in raw.get("checks", [])])
        self._results[key] = result
        return result

    def _save(self, key: str, result: SelfTest) -> None:
        self._results[key] = result
        try:
            book = json.loads(self._cache_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            book = {}
        book[key] = {"passed": result.passed, "message": result.message, "at": time.time(),
                     "checks": [{"name": c.name, "ok": c.ok, "note": c.note} for c in result.checks]}
        self.home.mkdir(parents=True, exist_ok=True)
        self._cache_path.write_text(json.dumps(book), encoding="utf-8")

    # -- finding and choosing ------------------------------------------------------------------------
    def _detect(self) -> None:
        home = Path.home()
        known = known_clients(home) if self.known is None else self.known
        found = find_engines(home, self.search_path, known, known_sockets(home) if self.known is None else [])
        with self._lock:
            self._found, self._detected = found, True

    def current(self) -> Engine | None:
        """The engine to use right now, without testing it: a running external one first, else Margin's own if installed."""
        with self._lock:
            external = pick(self._found)
        if external is not None:
            return external
        return self.lima.engine() if self.lima.installed() else None

    def _shared(self) -> list[Path]:
        return [self.share_dir, self.work_dir]

    def _test(self, engine: Engine, force: bool = False) -> SelfTest:
        cached = None if force else self._load(engine.key)
        if cached is not None:
            return cached
        result = run_selftest(engine, self._shared(), on_step=lambda label: self._set_progress("check", label))
        self._save(engine.key, result)
        return result

    def _set_progress(self, step: str, label: str, done: int = 0, total: int = 0) -> None:
        with self._lock:
            self._progress = {"step": step, "label": label, "done": done, "total": total, "fraction": (done / total) if total else None}
        self.on_change()

    def ensure_ready(self) -> Engine:
        """Called before the sandbox uses an engine. Finds one if nobody looked yet, starts Margin's own if it is
        stopped, runs the self-test once per engine, and refuses an engine that failed it."""
        if not self._detected:
            self._detect()
        engine = self.current()
        if engine is None:
            raise RuntimeNotReady("There is no container engine yet. Open Home, then Container engine, and set one up.")
        if engine.managed:
            try:
                self.lima.start()
            except LimaError as error:
                raise RuntimeNotReady(str(error)) from error
            engine = self.lima.engine()
        result = self._test(engine)
        if not result.passed:
            raise RuntimeNotReady(result.message)
        return engine

    # -- the status the screen shows -----------------------------------------------------------------
    def status(self) -> dict[str, object]:
        with self._lock:
            busy, progress, error, detected = self._busy, self._progress, self._error, self._detected
            stopped = [e.name for e in self._found if not e.running]
        engine = self.current()
        installed = self.lima.installed()
        running = installed and self.lima.is_running()
        result = self._load(engine.key) if engine else None
        can_install = self.supported
        if busy == "installing":
            state, message = "installing", "Setting up Margin's own engine. You can leave this page; it keeps going."
        elif busy == "checking" or not detected:
            state, message = "starting", "Looking at the container engine on this Mac."
        elif engine is None:
            state = "needs-install" if can_install else "not-found"
            if can_install:
                message = "Margin needs a container engine to run commands and the hidden browser safely. It can install a small one of its own."
                if stopped:
                    message = f"{', '.join(stopped)} is installed but not running. Start it and press Check again, or let Margin install its own."
            else:
                message = "Margin needs a container engine such as OrbStack or Docker Desktop. Install one, start it, then press Check again."
        elif result is not None and not result.passed:
            state, message = "failed-selftest", result.message
        elif result is None:
            state, message = "starting", "Testing that this engine keeps the sandbox away from your Mac."
        else:
            state, message = "ready", f"{engine.name} is ready."
        return {
            "state": state,
            "engine": {"name": engine.name, "kind": "managed" if engine.managed else "external", "path": engine.docker} if engine else None,
            "message": message,
            "canInstall": can_install,
            "managed": {"installed": installed, "running": bool(running)},
            "progress": progress if busy else None,
            "checks": [{"name": c.name, "ok": c.ok, "note": c.note} for c in result.checks] if result else [],
            "estimate": {"downloadMB": max(1, self.manifest.download_bytes() // 1_000_000), "minutes": 5, "diskGB": 4},
            "found": stopped,
            "error": error,
        }

    def wait(self) -> None:
        """Wait for the background work to finish (tests, and callers that need the result)."""
        thread = self._thread
        if thread is not None:
            thread.join()

    def _background(self, busy: str, work: Callable[[], None]) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._busy, self._error = busy, None

            def run() -> None:
                try:
                    work()
                except (LimaError, DownloadError) as error:
                    self._error = str(error)
                finally:
                    with self._lock:
                        self._busy, self._progress = "", None
                    self.on_change()

            self._thread = threading.Thread(target=run, daemon=True)
            self._thread.start()
        self.on_change()

    # -- actions --------------------------------------------------------------------------------------
    def check(self, wait: bool = False) -> None:
        """Look again for engines and run the self-test again (it forgets the remembered result)."""
        def work() -> None:
            self._detect()
            engine = self.current()
            if engine is not None:
                if engine.managed:
                    self.lima.start()
                    engine = self.lima.engine()
                self._test(engine, force=True)

        self._background("checking", work)
        if wait:
            self.wait()

    def install(self, confirm: bool) -> None:
        if confirm is not True:
            raise ConsentRequired("Margin needs your yes before it downloads anything.")

        def work() -> None:
            if not self._detected:
                self._detect()
            self.lima.install(self._set_progress)
            self._set_progress("check", "Checking that the new engine is safe")
            self._test(self.lima.engine(), force=True)

        self._background("installing", work)

    def start(self) -> None:
        if not self.lima.installed():
            raise RuntimeNotReady("Margin's own engine is not installed.")
        try:
            self.lima.start()
        except LimaError as error:
            raise RuntimeNotReady(str(error)) from error

    def stop(self) -> None:
        self.lima.stop()

    def stop_idle(self, last_used: float, idle_seconds: float, now: float | None = None) -> bool:
        """Stop Margin's own engine when nothing used it for a while: while it runs it holds gigabytes of memory."""
        if not self.lima.installed() or not self.lima.is_running():
            return False
        if (time.time() if now is None else now) - last_used <= idle_seconds:
            return False
        self.lima.stop()
        return True

    def remove(self, confirm: bool) -> None:
        if confirm is not True:
            raise ConsentRequired("Margin needs your yes before it removes its engine.")
        self.wait()
        self.lima.remove()
        with self._lock:
            self._results = {k: v for k, v in self._results.items() if k != self.lima.engine().key}
        self._error = None
        self.on_change()
