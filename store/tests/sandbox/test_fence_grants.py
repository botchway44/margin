"""`--shell-grant` (fence_grants.py): parsing, and the profile text each grant produces. Pure; the real-sandbox cases are in test_shell_headless_grants_system.py."""

from __future__ import annotations

import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import pytest

from chatstore.fence_grants import (
    NO_GRANTS,
    GrantError,
    Grants,
    live_forms,
    parse_grants,
)
from chatstore.fence_headless import HeadlessFence
from chatstore.fence_profile import ProfileError, profile_for
from chatstore.fence_scope import FenceScope

HOME = Path("/Users/real")


def scope(grants: Grants = NO_GRANTS, **over: object) -> FenceScope:
    base = HeadlessFence(
        homes=(HOME,), tmp_root=Path("/private/var/folders/aa/bb/T"), read_allow=(Path("/proj/work"), Path("/t/data/workspaces/w/chats/a")), git_dirs=(Path("/proj/work"),),
        data_names=(Path("/t/data"),), writable=(Path("/proj/work"), Path("/t/data/workspaces/w/chats/a/work")), live=live_forms([HOME]), grants=grants,
    )
    fence = replace(base, **over)
    return FenceScope(cwd=Path("/proj/work"), writable=(Path("/proj/work"),), readable_private=(Path("/t/data/workspaces/w/chats/a"),), data_names=(Path("/t/data"),),
                      deny_write_extra=(), margin_ports=(8124,), headless=fence)


def text(grants: Grants = NO_GRANTS, **over: object) -> list[str]:
    return [ln for ln in profile_for(scope(grants, **over), Path("/scratch")).splitlines() if ln.strip()]


def at(lines: list[str], needle: str) -> int:
    return next(i for i, ln in enumerate(lines) if needle in ln)


def last(lines: list[str], needle: str) -> int:
    return max(i for i, ln in enumerate(lines) if needle in ln)


def folders(tmp_path: Path) -> tuple[Path, Path]:
    home = tmp_path / "home"
    (home / ".margin").mkdir(parents=True)
    (home / "proj").mkdir()
    return home, home / "proj"


# ---- parsing -------------------------------------------------------------------------------------------------------------------------

def test_names_are_parsed_from_comma_lists_and_repeated_flags(tmp_path: Path) -> None:
    home, proj = folders(tmp_path)
    got = parse_grants(["network,home-read", "own-mac", f"path:{proj}", f"path-write:{proj}"], live=live_forms([home]), homes=[home])
    assert got.network and got.home_read and got.own_mac and not got.everything
    assert got.read_paths == (Path(proj.resolve()),) and got.write_paths == (Path(proj.resolve()),)
    assert got.names() == ["network", "home-read", "own-mac", f"path:{proj.resolve()}", f"path-write:{proj.resolve()}"]


def test_all_is_spelled_exactly_and_is_never_implied(tmp_path: Path) -> None:
    home, _ = folders(tmp_path)
    combined = parse_grants(["network,home-read,own-mac"], live=live_forms([home]), homes=[home])
    assert not combined.everything and "all" not in combined.names()
    assert parse_grants(["all"], live=live_forms([home]), homes=[home]).everything
    for bad in ("ALL", "everything", "*", "all-access"):
        with pytest.raises(GrantError):
            parse_grants([bad], live=[], homes=[home])


def test_the_unknown_name_message_lists_every_grant_name_including_git() -> None:
    with pytest.raises(GrantError) as raised:
        parse_grants(["bogus"], live=[], homes=[HOME])
    assert "network, home-read, own-mac, git, all, path:DIR and path-write:DIR" in str(raised.value)


@pytest.mark.parametrize("bad", ["bogus", "network2", "path", "path:", "path-write:", "net work", "home_read"])
def test_an_unknown_name_is_refused(bad: str) -> None:
    with pytest.raises(GrantError):
        parse_grants([bad], live=[], homes=[HOME])


def test_a_granted_folder_must_exist_be_absolute_and_not_hold_or_be_live_data(tmp_path: Path) -> None:
    home, proj = folders(tmp_path)
    live = live_forms([home])
    for bad in (f"path:{tmp_path}/missing", "path:relative/dir", "path:/", f"path:{home}", f"path:{home}/.margin", f"path:{home}/.margin/sub", f"path-write:{tmp_path}"):
        with pytest.raises(GrantError):
            parse_grants([bad], live=live, homes=[home])
    assert parse_grants([f"path-write:{proj}"], live=live, homes=[home]).write_paths


def test_no_flag_means_no_grants_and_grants_need_headless(tmp_path: Path) -> None:
    from chatstore.fence_headless import parse_shell_grants

    assert parse_shell_grants([], False) == NO_GRANTS and parse_shell_grants([], True) == NO_GRANTS
    with pytest.raises(GrantError):
        parse_shell_grants(["network"], False)
    assert parse_shell_grants(["network"], True).network


@pytest.mark.parametrize("args", [["--headless-shell", "--shell-grant", "bogus"], ["--shell-grant", "network"]])
def test_the_store_refuses_to_start_with_a_bad_grant(tmp_path: Path, args: list[str]) -> None:
    done = subprocess.run([sys.executable, "-m", "chatstore.server", "--db", str(tmp_path / "x" / "chats.db"), "--port", "0", *args], capture_output=True, text=True, timeout=60, check=False)
    assert done.returncode == 2 and "chatstore:" in done.stderr
    assert not (tmp_path / "x").exists(), "nothing was made before the refusal"


# ---- the profile text: rules exist only with the grant ----------------------------------------------------------------------------

GRANT_ONLY = ("(allow network-outbound (remote ip))", '(allow file-write* (subpath "/"))', '(allow network-outbound (remote ip "localhost:*"))')


def test_no_grant_rule_appears_without_a_grant() -> None:
    lines = text()
    for rule in GRANT_ONLY:
        assert rule not in lines
    assert "(deny network-outbound)" in lines and '(deny file-read* (subpath "/Users/real"))' in lines


def test_network_allows_outbound_ip_and_name_lookup_but_the_live_ports_stay_refused_last() -> None:
    lines = text(Grants(network=True))
    allow = at(lines, "(allow network-outbound (remote ip))")
    for port in (8123, 8124, 6026, 8888):
        assert last(lines, f'(deny network-outbound (remote ip "*:{port}"))') > allow
    assert "(deny network-bind)" in lines and "(deny network-inbound)" in lines  # listening is never granted
    assert "(deny network-outbound)" not in lines  # the plain deny would cancel the grant


def test_home_read_opens_the_home_but_not_the_live_data_or_the_keychain() -> None:
    lines = text(Grants(home_read=True))
    assert '(deny file-read* (subpath "/Users/real"))' not in lines
    assert '(deny file-read* (subpath "/Users/real/.ssh"))' not in lines  # the owner asked for access: the CLI warns about it
    assert '(deny file-read* (subpath "/Users/real/Library/Keychains"))' in lines
    assert '(deny file-read* (subpath "/Users/real/.margin"))' in lines and '(deny file-write* (subpath "/Users/real/.margin"))' in lines


def test_a_path_grant_reads_and_a_path_write_grant_writes() -> None:
    lines = text(Grants(read_paths=(Path("/data/in"),), write_paths=(Path("/data/out"),)))
    assert '(allow file-read* (subpath "/data/in"))' in lines and '(allow file-write* (subpath "/data/in"))' not in lines
    assert '(allow file-read* (subpath "/data/out"))' in lines and '(allow file-write* (subpath "/data/out"))' in lines
    assert at(lines, '(allow file-write* (subpath "/data/out"))') < last(lines, '(deny file-read* (subpath "/Users/real/.margin"))')


@pytest.mark.parametrize("bad", ['/data/a"b', "/data/a)b", "/data/a\nb"])
def test_a_granted_folder_with_a_bad_name_is_refused(bad: str) -> None:
    with pytest.raises(ProfileError):
        text(Grants(write_paths=(Path(bad),)))


def test_own_mac_turns_the_apps_shell_switches_on_but_not_the_internet() -> None:
    lines = text(Grants(own_mac=True))
    assert "(deny lsopen)" not in lines and "(deny appleevent-send)" not in lines
    assert '(deny network-outbound (remote ip "localhost:*"))' not in lines and "(allow network-outbound (remote unix-socket))" in lines
    assert "(deny network-outbound (remote ip))" in lines and '(allow network-outbound (remote ip "localhost:*"))' in lines
    assert all("/usr/bin/osascript" not in ln for ln in lines if ln.startswith("(deny process-exec"))
    assert '(deny network-outbound (remote ip "*:8124"))' in lines  # Margin's ports are refused whatever the switches say
    assert all("/usr/bin/osascript" in ln for ln in text() if ln.startswith("(deny process-exec"))


def test_all_writes_anywhere_but_the_always_denied_set_comes_last() -> None:
    lines = text(Grants(everything=True), git_dirs=())
    wide = at(lines, '(allow file-write* (subpath "/"))')
    for must_follow in ('(deny file-write* (subpath "/Users/real/.margin"))', '(deny file-read* (subpath "/Users/real/.margin"))', '(deny file-write* (subpath "/t/data"))',
                        '(deny network-outbound (remote ip "*:8124"))', '(deny file-read* (subpath "/Users/real/Library/Keychains"))'):
        assert last(lines, must_follow) > wide, must_follow
    assert '(deny file-read* (subpath "/Users/real"))' not in lines and "(allow network-outbound (remote ip))" in lines
    assert '(allow file-write* (subpath "/t/data/workspaces/w/chats/a/work"))' in lines  # the chat's own folder is allowed back after the data folder is refused again


def test_the_always_denied_set_survives_every_grant_combination() -> None:
    for grants in (Grants(git=True), Grants(network=True), Grants(home_read=True), Grants(own_mac=True), Grants(everything=True), Grants(write_paths=(Path("/data/out"),))):
        lines = text(grants)
        for rule in ('(deny file-write* (subpath "/Users/real/.margin"))', '(deny mach-lookup (global-name "com.apple.SecurityServer")', "(allow signal (target children))", "(deny user-preference-read)"):
            assert any(rule in ln for ln in lines), (grants, rule)
        assert at(lines, "(deny signal)") < at(lines, "(allow signal (target children))")
        assert any("/usr/bin/sudo" in ln for ln in lines if ln.startswith("(deny process-exec"))


def test_a_path_write_grant_naming_the_repo_lifts_only_its_git_hardening() -> None:
    assert any(".git/hooks" in ln for ln in text())
    assert not any(".git/hooks" in ln for ln in text(Grants(write_paths=(Path("/proj/work"),)), git_dirs=()))


# ---- grants come from the process argument only ---------------------------------------------------------------------------------------------

def test_a_request_body_cannot_add_grants_or_turn_the_fence_down(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import http.client
    import json
    import threading
    import urllib.request

    from fence_world import LOCAL, build_world

    from chatstore import shell_routes
    from chatstore.chatdirs import ChatDirs
    from chatstore.db import Store
    from chatstore.fence_run import ShellResult
    from chatstore.server import make_server

    world = build_world(tmp_path)
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w")
    seen: list[FenceScope] = []

    def recorder(command: str, scope_: FenceScope, **_: object) -> ShellResult:
        seen.append(scope_)
        return ShellResult(0, "fake", False, False, 0.0, 0, False)

    monkeypatch.setattr(shell_routes, "run_fenced", recorder)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {"http://app.local"}, chat_dirs=dirs, data_root=world.data, home=world.home, headless_shell=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_port
    token = json.load(LOCAL.open(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))["token"]
    try:
        body = {"command": "echo hi", "grants": ["all"], "grant": "all", "shell_grants": {"everything": True}, "network": True, "home_read": True, "own_mac": True,
                "headless": False, "headless_shell": False, "once": []}
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        conn.request("POST", "/api/shell/run", json.dumps(body), {"content-type": "application/json", "x-conversation-id": "a", "x-margin-ui": token})
        assert conn.getresponse().status == 200
    finally:
        server.shutdown()
        server.server_close()
    assert len(seen) == 1 and seen[0].headless is not None
    assert seen[0].headless.grants == NO_GRANTS and not seen[0].headless.grants.any, "the body must not add a grant"
    assert seen[0].own_mac.shell_local is False


# ---- the `git` grant: the working folder's git hardening is lifted, nothing else ------------------------------------------------------------

def test_git_is_a_grant_name_spelled_exactly_and_all_implies_it_without_being_implied_by_it(tmp_path: Path) -> None:
    home, _ = folders(tmp_path)
    only = parse_grants(["git"], live=live_forms([home]), homes=[home])
    assert only.git and only.git_free and not only.everything and only.names() == ["git"]
    assert Grants(everything=True).git_free and not Grants(everything=True).git
    assert not Grants(network=True, home_read=True, own_mac=True).git_free
    for bad in ("GIT", "gits", "git-free", "git:"):
        with pytest.raises(GrantError):
            parse_grants([bad], live=[], homes=[home])


def _git_text(grants: Grants) -> list[str]:
    return text(grants, git_dirs=() if grants.git_free else (Path("/proj/work"),), writable=(Path("/proj/work"), Path("/t/data/workspaces/w/chats/a/work")))


def test_the_git_hardening_is_present_without_the_grant_and_absent_in_the_working_folder_with_it() -> None:
    plain, free = _git_text(NO_GRANTS), _git_text(Grants(git=True))
    assert any(".git/hooks" in ln for ln in text()) and any("^/proj/work/.+/" in ln for ln in plain)
    assert not any("/proj/work/" in ln and ("\\.git" in ln or ".git/" in ln) for ln in free), "no hardening or nested rule names the working folder"
    assert not any(".gitmodules" in ln and "/proj/work" in ln for ln in free)
    for ln in free:
        assert "(deny file-write* (regex" not in ln or "/proj/work" not in ln


def test_the_chat_folders_and_the_scratch_folder_keep_the_nested_rule_under_the_git_grant() -> None:
    free = _git_text(Grants(git=True))
    assert any("^/scratch/.+/" in ln for ln in free)
    assert any("^/t/data/workspaces/w/chats/a/work/.+/" in ln for ln in free)


def test_all_lifts_the_working_folders_git_hardening_too() -> None:
    assert not any("/proj/work/" in ln and ".git" in ln for ln in _git_text(Grants(everything=True)))


def test_the_always_denied_set_still_comes_last_under_the_git_grant() -> None:
    lines = text(Grants(git=True), git_dirs=())
    for rule in ('(deny file-write* (subpath "/Users/real/.margin"))', '(deny file-read* (subpath "/Users/real/.margin"))', '(deny mach-lookup (global-name "com.apple.SecurityServer")',
                 "(allow signal (target children))", "(deny user-preference-read)"):
        assert any(rule in ln for ln in lines), rule
    assert any("/usr/bin/sudo" in ln for ln in lines if ln.startswith("(deny process-exec"))
