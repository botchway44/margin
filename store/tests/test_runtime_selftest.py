"""The isolation self-test: a container on the internal network must not reach this Mac (a throwaway listener plays the
chat store), a container on a normal network must (proof the check can see a leak), and shared folders must really be shared."""
from pathlib import Path

from chatstore.runtime_find import Engine
from chatstore.runtime_selftest import run_selftest
from runtime_fakes import fake_docker


def engine(tmp_path: Path, **kw: bool) -> Engine:
    return Engine("Fake", str(fake_docker(tmp_path / "bin", **kw)), None, running=True)


def test_a_safe_engine_passes_every_check(tmp_path: Path):
    shared = tmp_path / "share"
    result = run_selftest(engine(tmp_path), [shared])
    assert result.passed, result.message
    assert {c.name for c in result.checks} >= {"engine answers", "internal network cannot reach this Mac", "the check can see a leak", "shared folders are shared"}
    assert all(c.ok for c in result.checks)


def test_an_engine_whose_internal_network_reaches_the_mac_fails(tmp_path: Path):
    result = run_selftest(engine(tmp_path, leak=True), [tmp_path / "share"])
    assert not result.passed
    assert "can reach this Mac" in result.message and "not turned on" in result.message


def test_if_the_check_cannot_see_a_leak_it_proves_nothing_and_fails(tmp_path: Path):
    result = run_selftest(engine(tmp_path, no_control=True), [tmp_path / "share"])
    assert not result.passed
    assert "could not be checked" in result.message


def test_a_folder_that_is_not_shared_with_the_engine_fails_in_plain_words(tmp_path: Path):
    result = run_selftest(engine(tmp_path, share_ok=False), [tmp_path / "share"])
    assert not result.passed
    assert "folder" in result.message and "shar" in result.message


def test_an_engine_that_does_not_answer_fails_first(tmp_path: Path):
    result = run_selftest(engine(tmp_path, up=False), [tmp_path / "share"])
    assert not result.passed and result.checks[0].name == "engine answers" and not result.checks[0].ok


def test_the_self_test_removes_what_it_made(tmp_path: Path):
    shared = tmp_path / "share"
    run_selftest(engine(tmp_path), [shared])
    assert not any(p.name.startswith("selftest") for p in shared.iterdir())
    calls = (tmp_path / "bin" / "calls.log").read_text()
    assert "network rm" in calls and "--internal" in calls
