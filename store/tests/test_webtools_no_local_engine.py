"""The web tools tests must not depend on, or contact, a SearXNG on this Mac (C-451)."""

import os
import subprocess
import sys
from pathlib import Path

PLUGIN = '''
import pytest
from chatstore import webtools


@pytest.fixture(autouse=True)
def _no_local_engine(monkeypatch):
    def refuse(url=webtools.LOCAL_SEARCH_URL):
        raise AssertionError("test contacted the local search engine")

    monkeypatch.setattr(webtools, "local_up", refuse)
'''

HERE = Path(__file__).parent


def test_web_tools_and_search_engine_tests_never_probe_the_local_engine(tmp_path: Path) -> None:
    (tmp_path / "no_local_engine_guard.py").write_text(PLUGIN)
    run = subprocess.run(
        [sys.executable, "-m", "pytest", "-p", "no_local_engine_guard", "-q", "-p", "no:cacheprovider",
         str(HERE / "test_webtools.py"), str(HERE / "test_search_engines.py")],
        env={**os.environ, "PYTHONPATH": f"{tmp_path}{os.pathsep}{os.environ.get('PYTHONPATH', '')}"},
        capture_output=True, text=True, timeout=300, check=False,
    )
    assert run.returncode == 0, run.stdout[-2000:] + run.stderr[-500:]
