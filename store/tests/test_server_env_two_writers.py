"""server.env has two writers in two programs: the chat store (MODEL_FILE) and the desktop app's Configure save (config-set, in node).

Both take ONE lock file next to server.env (server.env.lock, exclusive create) and read, merge and write inside it. This runs the real store
writer against the real node `config-set`, each many times at once, and checks no value ever goes backwards and the last write of each key wins."""

from __future__ import annotations

import shutil
import subprocess
import threading
import time
from pathlib import Path

import pytest

from chatstore.firstrun_state import FirstRun

REPO = Path(__file__).resolve().parents[2]
ROUNDS = 300

NODE_WRITER = """
const { createServicesController } = require(process.argv[1]);
const c = createServicesController({ runSh: '/nonexistent', logDir: process.argv[2], uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile: process.argv[3], docker: '/nonexistent' });
process.stdin.once('data', async () => {
  for (let i = 1; i <= %d; i++) {
    const r = await c.run('config-set', { config: { SUMMARY_IDLE: String(100 + i) } });
    if (!r.ok) { console.error(JSON.stringify(r)); process.exit(2); }
  }
  console.log('done');
});
""" % ROUNDS


def values(text: str) -> tuple[int, int]:
    """(store counter, node counter) read from the file: MODEL_FILE=m0007.gguf is 7, SUMMARY_IDLE=107 is 7; a missing key is 0."""
    model = idle = 0
    for line in text.splitlines():
        key, _, value = line.partition("=")
        if key == "MODEL_FILE" and model == 0:
            model = int(value[1:5])
        elif key == "SUMMARY_IDLE" and idle == 0:
            idle = int(value) - 100
    return model, idle


def test_the_store_and_the_desktop_never_lose_each_others_saves(tmp_path: Path) -> None:
    node = shutil.which("node") or "/opt/homebrew/opt/node@24/bin/node"
    if not Path(node).exists():
        pytest.skip("node is not installed")
    env_file = tmp_path / "server.env"
    store = FirstRun(tmp_path, server_env=env_file)
    proc = subprocess.Popen([node, "-e", NODE_WRITER, str(REPO / "desktop/services/controller.js"), str(tmp_path), str(env_file)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    seen: list[tuple[int, int]] = []
    stop = threading.Event()

    def sample() -> None:
        while not stop.is_set():
            try:
                seen.append(values(env_file.read_text()))
            except (OSError, ValueError):
                pass

    sampler = threading.Thread(target=sample)
    sampler.start()
    try:
        assert proc.stdin is not None
        proc.stdin.write("go\n")
        proc.stdin.flush()
        for i in range(1, ROUNDS + 1):
            if i == ROUNDS // 2:
                # the node program takes a while to start; hold half way until it has really begun saving, so the two overlap on any machine
                deadline = time.monotonic() + 30
                while values(env_file.read_text())[1] < 1 and time.monotonic() < deadline:
                    time.sleep(0.001)
            store.set_server_env("MODEL_FILE", f"m{i:04d}.gguf")
        out, err = proc.communicate(timeout=120)
    finally:
        stop.set()
        sampler.join()
        if proc.poll() is None:
            proc.kill()
    assert proc.returncode == 0 and "done" in out, err
    assert values(env_file.read_text()) == (ROUNDS, ROUNDS), env_file.read_text()  # the last save of each writer is the one that stays
    backwards = [(a, b) for a, b in zip(seen, seen[1:]) if b[0] < a[0] or b[1] < a[1]]
    assert not backwards, backwards[:5]
    assert len(seen) > 10
    # the two writers really overlapped: some sample has BOTH counters strictly between 0 and the round count (a run where one finished before the other started proves nothing)
    assert any(0 < a < ROUNDS and 0 < b < ROUNDS for a, b in seen), f"the writers never interleaved ({len(seen)} samples)"
    assert not list(tmp_path.glob("server.env.lock"))  # the lock is let go
