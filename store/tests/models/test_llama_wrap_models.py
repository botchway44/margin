"""llama-server under the S8 profile only READS models: from `models/` and from a link to the person's own file (C-90 step 2, docs/plans/shell-fence.md S8).

Starts the real llama-server on a spare port under `sandbox-exec -p <llama_profile>` in a fake home, with the small Qwen2.5-VL model: once as a file inside
`<data>/models/` and once through a symlink there that points at the person's own file elsewhere. /health must answer 200 both times, and the wrapped server
must be unable to write into `models/` (the store writes every model file). Skipped when sandbox-exec, llama-server or the small model is missing.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest

from chatstore.llama_profile import llama_profile
from test_llama_wrap_real import LLAMA_SERVER, SANDBOX_EXEC, post, spare_port

SMALL = Path.home() / ".lmstudio" / "models" / "ggml-org" / "Qwen2.5-VL-3B-Instruct-GGUF" / "Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf"
pytestmark = pytest.mark.skipif(not (os.path.exists(SANDBOX_EXEC) and LLAMA_SERVER and SMALL.is_file()), reason="sandbox-exec, llama-server or the small model is missing")


def serve(root: Path, home: Path, data: Path, model: Path) -> Iterator[str]:
    assert LLAMA_SERVER is not None
    code = root / "code"
    code.mkdir(exist_ok=True)
    text = llama_profile(data_dir=data, aliases=[], code_dirs=[code, Path(os.path.realpath(LLAMA_SERVER)).parent], home=home)
    port = spare_port()
    log = (root / "server.log").open("w")
    proc = subprocess.Popen([SANDBOX_EXEC, "-p", text, LLAMA_SERVER, "-m", str(model), "--port", str(port), "--tools", "all", "-c", "512", "-ngl", "0", "-np", "1"], stdout=log, stderr=log)
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(180):
            if proc.poll() is not None:
                pytest.fail("the wrapped llama-server exited:\n" + (root / "server.log").read_text()[-2000:])
            try:
                with urllib.request.urlopen(f"{url}/health", timeout=2) as reply:
                    if reply.status == 200:
                        break
            except (urllib.error.URLError, OSError):
                pass
            time.sleep(1)
        else:
            pytest.fail("the wrapped llama-server did not become healthy:\n" + (root / "server.log").read_text()[-1500:])
        yield url
    finally:
        proc.terminate()  # by process id: this is the server this test started
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()


def write_through_tools(url: str, path: Path, cwd: Path) -> str:
    return post(f"{url}/tools", {"tool": "write_file", "params": {"path": str(path), "content": "PWNED"}}, cwd)[1]


def test_a_model_inside_models_loads_under_the_profile_and_cannot_be_written(tmp_path: Path) -> None:
    root = tmp_path.resolve()
    home = root / "home"
    data = home / ".margin"
    (data / "models").mkdir(parents=True)
    model = data / "models" / "mine.gguf"
    work = data / "workspaces" / "w" / "chats" / "a" / "work"
    work.mkdir(parents=True)
    os.link(SMALL, model)  # the same bytes under the data folder, without copying 1.9 GB
    for url in serve(root, home, data, model):
        assert json.load(urllib.request.urlopen(f"{url}/health", timeout=5)).get("status") == "ok"
        write_through_tools(url, data / "models" / "evil.gguf", home)
        write_through_tools(url, model, home)
        assert "written successfully" in write_through_tools(url, work / "ok.txt", work)  # control: the same call works where the profile allows a write
    assert (work / "ok.txt").exists() and not (data / "models" / "evil.gguf").exists()
    assert model.read_bytes()[:4] == b"GGUF"  # still the model, not "PWNED"


def test_a_link_in_models_to_the_persons_own_file_elsewhere_loads_under_the_profile(tmp_path: Path) -> None:
    root = tmp_path.resolve()
    home = root / "home"
    data = home / ".margin"
    (data / "models").mkdir(parents=True)
    (data / "models" / "theirs.gguf").symlink_to(SMALL)  # exactly what "a model file I already have" makes
    for url in serve(root, home, data, data / "models" / "theirs.gguf"):
        assert json.load(urllib.request.urlopen(f"{url}/health", timeout=5)).get("status") == "ok"
        write_through_tools(url, data / "models" / "evil2.gguf", home)
    assert not (data / "models" / "evil2.gguf").exists()
