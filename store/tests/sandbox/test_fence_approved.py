"""C-474: the per-command `approved` flag of a headless store. Profile text and `prepare` here (pure); the real-sandbox case is test_shell_headless_approved_system.py."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.fence_grants import Grants
from chatstore.fence_headless import HeadlessFence, headless_rules
from chatstore.fence_profile import sbpl_quote

HOME = Path("/Users/real")
LIVE = Path("/Users/real/.margin")
DATA = Path("/Users/real/.margin")
ALLOW_READ = '(allow file-read* (subpath "/"))'
ALLOW_WRITE = '(allow file-write* (subpath "/"))'


def fence(grants: Grants) -> HeadlessFence:
    return HeadlessFence(homes=(HOME,), tmp_root=Path("/private/var/folders/aa/bb/T"), read_allow=(Path("/proj/work"),), git_dirs=(Path("/proj/work"),),
                         data_names=(DATA,), live=(LIVE,), live_ports=(8124,), writable=(Path("/proj/work"),), grants=grants)


def rules(grants: Grants) -> list[str]:
    return headless_rules(fence(grants), Path("/scratch"), sbpl_quote)


def test_approved_opens_the_machine_and_lifts_the_made_denies() -> None:
    text = "\n".join(rules(Grants(approved=True)))
    assert ALLOW_READ in text and ALLOW_WRITE in text
    assert f'(deny file-read* (subpath "{HOME}"))' not in text  # the home deny is gone
    assert f'(deny file-read* (subpath "{LIVE}"))' not in text and f'(deny file-write* (subpath "{LIVE}"))' not in text  # live folders
    assert ".ssh" not in text and "Keychains" not in text  # secret rules
    assert f'(deny file-read* (subpath "{DATA}"))' not in text  # data-name re-deny
    assert "8124" not in text  # live-port rules


def test_not_approved_keeps_every_deny_and_has_no_allow_all() -> None:
    for grants in (Grants(), Grants(home_read=True), Grants(everything=True)):
        text = "\n".join(rules(grants))
        assert ALLOW_READ not in text
        assert f'(deny file-read* (subpath "{LIVE}"))' in text and f'(deny file-write* (subpath "{LIVE}"))' in text
        assert "Keychains" in text
    plain = "\n".join(rules(Grants()))
    assert f'(deny file-read* (subpath "{HOME}"))' in plain and ".ssh" in plain
    everything = "\n".join(rules(Grants(everything=True)))
    assert f'(deny file-write* (subpath "{DATA}"))' in everything and "8124" in everything


def test_approved_keeps_sudo_process_exec_signal_and_service_denies() -> None:
    text = "\n".join(rules(Grants(approved=True)))
    assert "(deny process-exec" in text and "/usr/bin/sudo" in text
    assert "(deny mach-lookup" in text and "SecurityServer" in text
    assert "(allow signal (target children))" in text
    assert "(deny user-preference-read)" in text
    assert "(deny network-outbound)" in text  # network stays its own grant
    assert ".git/hooks" in text  # git hardening of the working folder


def test_approved_alone_does_not_grant_network() -> None:
    assert "(deny network-outbound)" in rules(Grants(approved=True))
    assert "(deny network-outbound)" not in rules(Grants(approved=True, network=True))


def test_the_flag_is_not_one_of_the_grants_the_owner_writes() -> None:
    assert Grants(approved=True).names() == []


def _prepare(world: World, body: dict[str, object], *, headless: bool) -> shell_routes.Prepared | tuple[int, dict[str, object]]:
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w")
    return shell_routes.prepare({"command": "echo hi", **body}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=world.elsewhere, once=[], headless=headless)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


@pytest.fixture(autouse=True)
def _available(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)


def approved_of(ready: shell_routes.Prepared | tuple[int, dict[str, object]]) -> bool:
    assert isinstance(ready, shell_routes.Prepared) and ready.scope.headless is not None
    return ready.scope.headless.grants.approved


def test_prepare_honours_exactly_true_in_headless(world: World) -> None:
    assert approved_of(_prepare(world, {"approved": True}, headless=True)) is True
    assert approved_of(_prepare(world, {}, headless=True)) is False
    for value in ("true", 1, "yes", None, [True]):
        assert approved_of(_prepare(world, {"approved": value}, headless=True)) is False


def test_prepare_ignores_approved_when_the_store_is_not_headless(world: World) -> None:
    ready = _prepare(world, {"approved": True}, headless=False)
    assert isinstance(ready, shell_routes.Prepared) and ready.scope.headless is None


def test_approved_skips_the_private_data_refusal_only_when_approved_and_headless(world: World) -> None:
    command = f"cat {world.data}/prefs.json"
    assert _prepare(world, {"command": command}, headless=True)[0] == 403
    assert _prepare(world, {"command": command, "approved": "true"}, headless=True)[0] == 403
    assert _prepare(world, {"command": command, "approved": True}, headless=False)[0] == 403
    assert isinstance(_prepare(world, {"command": command, "approved": True}, headless=True), shell_routes.Prepared)


def test_the_command_text_cannot_set_it(world: World) -> None:
    assert approved_of(_prepare(world, {"command": "echo approved=True approved: true"}, headless=True)) is False


def test_replace_keeps_the_other_grants() -> None:
    assert replace(Grants(network=True), approved=True).has_network
