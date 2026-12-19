"""GET /api/models/state: is there a chat model Margin can use at all? (docs/plans/change-model.md 3.7, C-333)

One answer, built from facts and never guessed: the files on this Mac (the same search run.sh makes), the `MODEL_FILE` line of server.env, and the model's own
health (model_retry.py, which wraps model_health.py).

  ok            the model answers
  loading       the model is starting; nothing is wrong yet
  no-model      there is no model file anywhere Margin looks, and none was ever chosen
  missing-file  MODEL_FILE names a file that is gone, and no other model file can take its place
  failing       alive but every request fails (the existing Home line and Restart stay as they are)
  down          nothing answers. This says nothing about WHY: the person may have stopped the model on purpose (Systems > Chat model > Stop), and the store's retry
                countdown cannot tell that from a model that will not start. `gaveUp` is only that countdown; the page asks the desktop app (whose watchdog knows)
                before it shows "The chat model will not start", and the browser, which has no desktop app, never shows it

`words` is the plain sentence for the page; `gaveUp` and `retry` are the store's own retry countdown, informational only.
The file search is cached for a few seconds: the page asks every few seconds and the folders can be large.
"""

from __future__ import annotations

import os
import re
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .firstrun_state import _SHARD, has_gguf_magic, safe_name

CACHE_SECONDS = 5.0
MAX_DEPTH = 5  # the same depth as run.sh's `find -maxdepth 5`
_EXTRA = re.compile(r"^(mmproj|mtp)|-draft", re.IGNORECASE)  # vision and drafter files are never the chat model (run.sh, desktop/lib.js)
LEGACY = Path(".lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf")

WORDS = {
    "no-model": "Margin has no model to chat with yet.",
    "missing-file": "The model file Margin used is gone.",
    "down": "The chat model will not start.",
}


def _later_shard(name: str) -> bool:
    found = _SHARD.fullmatch(name)
    return bool(found) and int(found["n"]) >= 2


def _walk(folder: Path, depth: int = MAX_DEPTH) -> list[Path]:
    """Chat-model files under a folder, links followed, vision, drafter and later shards left out, sorted the way run.sh sorts (by bytes of the path)."""
    found: list[Path] = []
    for root, dirs, names in os.walk(folder, followlinks=True):
        if len(Path(root).relative_to(folder).parts) + 1 >= depth:  # files here are `parts + 1` deep: find -maxdepth 5 reaches four folders down, no further
            dirs[:] = []
        for name in names:
            if name.lower().endswith(".gguf") and not _EXTRA.search(name) and not _later_shard(name):
                found.append(Path(root, name))
    return sorted(found, key=lambda p: str(p).encode())


def configured_name(server_env: Path) -> str | None:
    """The MODEL_FILE of server.env the way run.sh reads it: the first line whose value passes the name check. None when there is none."""
    try:
        text = server_env.read_text(encoding="utf-8")
    except OSError:
        return None
    for line in text.splitlines():
        if line.startswith("MODEL_FILE=") and safe_name(line[len("MODEL_FILE="):]):
            return line[len("MODEL_FILE="):]
    return None


def named_something(server_env: Path) -> bool:
    """server.env has a MODEL_FILE line at all (even a refused one): a model was chosen once."""
    try:
        return any(line.startswith("MODEL_FILE=") for line in server_env.read_text(encoding="utf-8").splitlines())
    except OSError:
        return False


def find_chat_model(data_dir: Path, server_env: Path, home: Path, environ: dict[str, str]) -> Path | None:
    """The chat model run.sh would load: MODEL, else MODEL_FILE inside models/, else the legacy Qwen4 path, else the first real .gguf in MODELS, models/,
    ~/.lmstudio/models, ~/.cache/llama.cpp, ~/Library/Caches/llama.cpp. The twin of findChatModel in desktop/lib.js (tests/models/test_model_choice_parity.py keeps them equal)."""
    if environ.get("MODEL"):
        return Path(environ["MODEL"]) if Path(environ["MODEL"]).exists() else None
    name = configured_name(server_env)
    refused = data_dir / "models" / name if name else None
    if refused is not None and has_gguf_magic(refused) and refused.resolve().name.lower().endswith(".gguf"):
        return refused
    if not environ.get("MODELS") and (home / LEGACY).exists():
        return home / LEGACY
    folders = [Path(environ["MODELS"])] if environ.get("MODELS") else []
    folders += [data_dir / "models", home / ".lmstudio/models", home / ".cache/llama.cpp", home / "Library/Caches/llama.cpp"]
    for folder in folders:
        if not folder.is_dir():
            continue
        for candidate in _walk(folder):
            if candidate != refused and has_gguf_magic(candidate):
                return candidate
    return None


class ModelsState:
    """The state of the chat model's files and health. `health` is `gate.retry.answer` (model_retry.py)."""

    def __init__(self, data_dir: Path, server_env: Path, health: Callable[[], dict], home: Path | None = None, environ: dict[str, str] | None = None,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self.data_dir, self.server_env, self._health = data_dir, server_env, health
        self.home = home or Path.home()
        self.environ = dict(os.environ) if environ is None else environ
        self._clock = clock
        self._lock = threading.Lock()
        self._found: tuple[float, bool] | None = None  # (when, a model file exists)

    def _has_file(self) -> bool:
        with self._lock:
            if self._found is not None and self._clock() - self._found[0] < CACHE_SECONDS:
                return self._found[1]
        present = find_chat_model(self.data_dir, self.server_env, self.home, self.environ) is not None
        with self._lock:
            self._found = (self._clock(), present)
        return present

    def state(self) -> dict[str, object]:
        health = self._health()
        retry = health.get("retry") if isinstance(health.get("retry"), dict) else {}
        phase = retry.get("phase", "idle") if isinstance(retry, dict) else "idle"
        base: dict[str, object] = {"retry": phase}
        if health["state"] == "ok":
            return {**base, "state": "ok", "words": "", "gaveUp": False}
        if health["state"] == "loading":
            return {**base, "state": "loading", "words": "", "gaveUp": False}
        if not self._has_file():  # nothing can run: this is true however the health looks
            state = "missing-file" if named_something(self.server_env) else "no-model"
            return {**base, "state": state, "words": WORDS[state], "gaveUp": False}
        if health["state"] == "failing":
            return {**base, "state": "failing", "words": "", "gaveUp": False}
        return {**base, "state": "down", "words": WORDS["down"], "gaveUp": phase == "gave_up"}  # whether to SHOW it is the desktop watchdog's call, never this countdown's
