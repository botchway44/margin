"""The sandbox using the runtime's engine instead of a bare `docker`: the engine's program and socket are used, an engine
that failed the self-test is never used, and a managed engine (a VM) only sees folders under its shared folder."""
from pathlib import Path

import pytest

from chatstore.browser import HeadlessBrowser
from chatstore.runtime import Runtime
from chatstore.runtime_find import Engine, known_clients
from chatstore.sandbox import Sandbox, SandboxError
from runtime_fakes import fake_docker


def runtime_with(tmp_path: Path, **fake: bool) -> tuple[Runtime, Path]:
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin", **fake)
    return Runtime(home / "rt", home / "work", search_path="", known=known_clients(home, system=False), supported=True), home / ".orbstack" / "bin"


def test_commands_go_to_the_engine_the_runtime_chose_with_its_socket(tmp_path: Path):
    rt, bindir = runtime_with(tmp_path)
    sb = Sandbox(tmp_path / "sb", runtime=rt, proxy_script=tmp_path / "p.py")
    sb.ensure_up()
    calls = (bindir / "calls.log").read_text()
    assert " :: run -d --name llama-sandbox " in calls and "--internal" in calls


def test_an_engine_that_failed_the_self_test_is_never_asked_to_run_the_sandbox(tmp_path: Path):
    rt, bindir = runtime_with(tmp_path, leak=True)
    sb = Sandbox(tmp_path / "sb", runtime=rt, proxy_script=tmp_path / "p.py")
    with pytest.raises(SandboxError, match="can reach this Mac"):
        sb.ensure_up()
    assert "run -d --name llama-sandbox" not in (bindir / "calls.log").read_text()


def test_with_no_engine_the_sandbox_says_where_to_set_one_up(tmp_path: Path):
    rt = Runtime(tmp_path / "rt", tmp_path / "work", search_path="", known=[], supported=True)
    rt.check(wait=True)
    sb = Sandbox(tmp_path / "sb", runtime=rt)
    assert sb.docker_up() is False
    with pytest.raises(SandboxError, match="Container engine"):
        sb.ensure_up()
    assert "container engine" in (sb.setup_needed() or "")


def test_a_sandbox_without_a_runtime_is_unchanged_and_needs_no_setup(tmp_path: Path):
    assert Sandbox(tmp_path / "sb", docker="/bin/false").setup_needed() is None


def test_a_managed_engine_gets_copies_of_the_scripts_under_the_shared_folder(tmp_path: Path):
    rt, _ = runtime_with(tmp_path)
    script = tmp_path / "egress_proxy.py"
    script.write_text("print(1)")
    folder = tmp_path / "browser"
    folder.mkdir()
    (folder / "a.py").write_text("x")
    sb = Sandbox(tmp_path / "sb", runtime=rt, proxy_script=script)
    assert sb.shared(script) == script  # an engine that shares the whole home needs no copy
    rt.current = lambda: Engine("Margin's own engine", "/x/docker", "unix:///s", True, True)
    copy = sb.shared(script)
    assert copy.parent == rt.share_dir and copy.read_text() == "print(1)"
    assert (sb.shared(folder) / "a.py").read_text() == "x"
    assert any(x.endswith(f"{rt.share_dir / 'egress_proxy.py'}:/proxy.py:ro") for x in sb.proxy_command())


def test_the_hidden_browser_mounts_its_agent_folder_through_shared(tmp_path: Path):
    rt, _ = runtime_with(tmp_path)
    sb = Sandbox(tmp_path / "sb", runtime=rt)
    folder = tmp_path / "browser"
    folder.mkdir()
    rt.current = lambda: Engine("Margin's own engine", "/x/docker", "unix:///s", True, True)
    hb = HeadlessBrowser(sb, files=folder)
    mount = hb.container_command()[hb.container_command().index("-v") + 1]
    assert mount.startswith(str(rt.share_dir))
