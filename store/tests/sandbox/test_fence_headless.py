"""`--headless-shell` (plan-cli-shell-tool S2): the profile text, the environment allowlist, the sweep and the routes. Pure apart from `ps` in the sweep tests.
The real-sandbox cases are in test_shell_headless_system.py."""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import pwd
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path

import pytest
from fence_world import LOCAL, World, build_world

import chatstore.fence_headless as fh
from chatstore import shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_grants import Grants
from chatstore.fence_headless import (
    HeadlessFence,
    headless_env,
    headless_for,
    headless_rules,
    sweep,
    sweep_until_clear,
)
from chatstore.fence_profile import ProfileError, network_rules, profile_for, sbpl_quote
from chatstore.fence_run import fence_env
from chatstore.fence_scope import FenceScope
from chatstore.local_access import OFF, OwnMac
from chatstore.server import StoreHTTPServer, make_server

ORIGIN = "http://app.local"
ALL_ON = OwnMac(True, True, True, True, True, True, True)
REAL_HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)


def scope(headless: HeadlessFence | None = None, own_mac: OwnMac = OFF) -> FenceScope:
    return FenceScope(
        cwd=Path("/proj/work"), writable=(Path("/proj/work"),), readable_private=(Path("/t/data/workspaces/w/chats/a"),),
        data_names=(Path("/t/data"), Path("/h/.llama-ui-lab")), deny_write_extra=(Path("/code/margin"),), margin_ports=(8124,),
        headless=headless, own_mac=own_mac,
    )


def fence(*, homes: tuple[Path, ...] = (Path("/Users/real"),), tmp_root: Path = Path("/private/var/folders/aa/bb/T"),
          read_allow: tuple[Path, ...] = (Path("/proj/work"), Path("/Users/real/.nvm/versions/node/v20")), git_dirs: tuple[Path, ...] = (Path("/proj/work"),)) -> HeadlessFence:
    return HeadlessFence(homes=homes, tmp_root=tmp_root, read_allow=read_allow, git_dirs=git_dirs)


def lines(text: str) -> list[str]:
    return [ln for ln in text.splitlines() if ln.strip()]


def at(text: str, needle: str) -> int:
    return next(i for i, ln in enumerate(lines(text)) if needle in ln)


def last_at(text: str, needle: str) -> int:
    return max(i for i, ln in enumerate(lines(text)) if needle in ln)


# ---- app mode stays byte-identical -------------------------------------------------------------------------------------------------------

def test_app_profile_is_byte_identical_to_before() -> None:
    plain = FenceScope(cwd=Path("/proj/work"), writable=(Path("/proj/work"),), readable_private=(Path("/h/.margin/workspaces/w/chats/a"),),
                       data_names=(Path("/h/.margin"), Path("/h/.llama-ui-lab")), deny_write_extra=(Path("/code/margin"),), margin_ports=(8124,))
    text = profile_for(plain, Path("/scratch"))
    assert hashlib.sha256(text.encode()).hexdigest() == "ec57e5319283bb761afdd9759177b865b1934d4fdc8013c1557e2a29d67950c1"


def test_app_environment_is_byte_identical_to_before() -> None:
    env = fence_env(Path("/scratch"), {"A": "1", "FAKE_TOKEN": "x"})
    assert hashlib.sha256(repr(sorted(env.items())).encode()).hexdigest() == "0a02b0cbd810a8234945277c3bcb46465a4b9e23add6c06203ec805b17405c68"


def test_no_headless_rule_appears_without_the_flag() -> None:
    text = profile_for(scope(headless=None, own_mac=ALL_ON), Path("/scratch"))
    for word in ("network-inbound", "SecurityServer", "pasteboard", "/usr/bin/sudo", ".git/hooks", "/Users/real"):
        assert word not in text
    assert "(deny network-outbound)" not in lines(text)


# ---- rule order and content ------------------------------------------------------------------------------------------------------------

def test_headless_rules_come_after_the_network_rules_and_every_allow() -> None:
    text = profile_for(scope(fence()), Path("/scratch"))
    assert at(text, "(deny network-outbound)") > last_at(text, '(deny network-outbound (remote ip "*:8124"))')
    assert at(text, '(deny file-read* (subpath "/Users/real"))') > last_at(text, '(allow file-write* (subpath "/proj/work"))')
    assert lines(text)[-1].startswith("(")  # the profile ends with a rule, not prose
    for kind in ("(deny network-outbound)", "(deny network-inbound)", "(deny network-bind)"):
        assert kind in lines(text)
    allow_lookup = last_at(text, '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))')
    for refusal in ('(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))', "(deny network-outbound (remote ip))", "(deny network-outbound (remote unix-socket))"):
        assert last_at(text, refusal) > allow_lookup  # the name-lookup allow is overridden by name, not only by the plain deny


def test_the_home_deny_comes_before_the_allow_back_and_each_allow_back_is_a_subpath() -> None:
    text = profile_for(scope(fence()), Path("/scratch"))
    deny = at(text, '(deny file-read* (subpath "/Users/real"))')
    assert at(text, '(allow file-read* (subpath "/Users/real/.nvm/versions/node/v20"))') > deny
    assert last_at(text, '(allow file-read* (subpath "/proj/work"))') > deny
    assert at(text, '(deny file-read* (subpath "/private/var/folders/aa/bb/T"))') < at(text, '(allow file-read* (subpath "/scratch"))')


def test_ancestors_of_allowed_paths_inside_the_home_get_metadata_only() -> None:
    text = profile_for(scope(fence()), Path("/scratch"))
    for parent in ("/Users/real", "/Users/real/.nvm", "/Users/real/.nvm/versions", "/Users/real/.nvm/versions/node"):
        assert f'(allow file-read-metadata (literal "{parent}"))' in lines(text)
    assert '(allow file-read-metadata (literal "/Users"))' not in lines(text)  # outside the denied folder: nothing to carve out
    inside = profile_for(scope(fence()), Path("/private/var/folders/aa/bb/T/margin-fence-x"))
    assert '(allow file-read-metadata (literal "/private/var/folders/aa/bb/T"))' in lines(inside)


def test_the_live_margin_folders_of_the_real_home_are_denied_again_after_the_allow_back() -> None:
    text = profile_for(scope(fence(read_allow=(Path("/Users/real/.margin/x"),))), Path("/scratch"))
    for name in (".margin", ".llama-ui-lab", "Library/Application Support/Margin", "Library/Application Support/llama-chat-desktop",
                 "Library/Application Support/Llama Chat", "Library/Application Support/llama-ui-lab"):
        for op in ("read", "write"):
            assert last_at(text, f'(deny file-{op}* (subpath "/Users/real/{name}"))') > last_at(text, '(allow file-read* (subpath "/Users/real/.margin/x"))')


def test_two_homes_are_both_denied() -> None:
    text = profile_for(scope(fence(homes=(Path("/Users/real"), Path("/tmp/fakehome")))), Path("/scratch"))
    assert '(deny file-read* (subpath "/Users/real"))' in lines(text)
    assert '(deny file-read* (subpath "/tmp/fakehome"))' in lines(text)


def test_own_mac_switches_are_ignored_in_headless() -> None:
    on = profile_for(scope(fence(), own_mac=ALL_ON), Path("/scratch"))
    off = profile_for(scope(fence(), own_mac=OwnMac()), Path("/scratch"))
    assert on == off
    assert "(allow network-outbound (remote unix-socket))" not in on
    assert "(deny lsopen)" in on and "(deny appleevent-send)" in on and '(deny network-outbound (remote ip "localhost:*"))' in on


def test_git_folder_is_write_refused_then_everyday_writes_allowed_then_control_files_refused_last() -> None:
    text = profile_for(scope(fence()), Path("/scratch"))
    deny_all = last_at(text, '(deny file-write* (subpath "/proj/work/.git"))')
    allow_back = at(text, '(allow file-write* (subpath "/proj/work/.git/objects")')
    last_denies = [last_at(text, rule) for rule in (
        '(deny file-write* (regex #"^/proj/work/\\.git/config[^/]*$"))', '(deny file-write* (literal "/proj/work/.git/commondir"))',
        '(subpath "/proj/work/.git/hooks") (subpath "/proj/work/.git/info") (subpath "/proj/work/.git/objects/info") (subpath "/proj/work/.git/modules")')]
    assert deny_all < allow_back < min(last_denies)
    assert '(deny file-write-unlink (literal "/proj/work/.git"))' in lines(text)
    assert not any(ln.startswith("(allow file-write*") and ("hooks" in ln or "/info" in ln or "config" in ln or "commondir" in ln) for ln in lines(text)[deny_all:])


def test_a_git_link_or_file_makes_the_profile_refuse() -> None:
    from chatstore.fence_headless import HeadlessRefused

    with pytest.raises(HeadlessRefused):
        profile_for(scope(replace(fence(), git_bad=(Path("/proj/work"),))), Path("/scratch"))


def test_keychain_clipboard_and_privilege_denies_are_present() -> None:
    text = profile_for(scope(fence()), Path("/scratch"))
    for name in ("com.apple.SecurityServer", "com.apple.securityd", "com.apple.secd", "com.apple.pasteboard.1", "com.apple.windowserver.active"):
        assert f'(global-name "{name}")' in text
    for path in ("/usr/bin/sudo", "/usr/bin/su", "/usr/bin/login", "/usr/bin/osascript"):
        assert f'(literal "{path}")' in text


@pytest.mark.parametrize("bad", ['/Users/a"b', "/Users/a\nb", "/Users/a)b", "/Users/a\\b"])
def test_quoting_refuses_bad_names_everywhere_a_path_goes(bad: str) -> None:
    bad_fences = (fence(homes=(Path(bad),)), fence(tmp_root=Path(bad)), fence(read_allow=(Path(bad),)), fence(git_dirs=(Path(bad),)))
    for broken in bad_fences:
        with pytest.raises(ProfileError):
            profile_for(scope(broken), Path("/scratch"))


def test_the_profile_refuses_the_sweep_probe_inside_the_scratch_folder() -> None:
    assert '(deny file-read-data (literal "/scratch/.fence-run"))' in lines(profile_for(scope(fence()), Path("/scratch")))


def test_headless_rules_alone_refuse_a_bad_scratch() -> None:
    with pytest.raises(ProfileError):
        headless_rules(fence(), Path('/s"x'), sbpl_quote)


# ---- headless_for ----------------------------------------------------------------------------------------------------------------------

def test_the_real_home_is_the_passwd_home_never_the_environment(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path / "decoy"))
    found = headless_for(scope(), os.environ.get("PATH", ""), tmp_root=tmp_path)
    assert Path(os.path.realpath(REAL_HOME)) in found.homes
    assert Path(os.path.realpath(tmp_path / "decoy")) not in found.homes


def test_an_extra_home_is_added_never_instead(tmp_path: Path) -> None:
    fake = tmp_path / "fakehome"
    fake.mkdir()
    found = headless_for(scope(), "", extra_home=str(fake), tmp_root=tmp_path)
    assert Path(os.path.realpath(fake)) in found.homes and Path(os.path.realpath(REAL_HOME)) in found.homes


def test_a_relative_extra_home_is_ignored(tmp_path: Path) -> None:
    found = headless_for(scope(), "", extra_home="relative/home", tmp_root=tmp_path)
    assert all(h.is_absolute() for h in found.homes) and len(found.homes) == 1


def test_path_entries_under_the_home_allow_the_entry_and_its_library_folders_only(tmp_path: Path) -> None:
    home = tmp_path / "fakehome"
    (home / ".nvm/versions/node/v20/bin").mkdir(parents=True)
    (home / "bin").mkdir()
    path = f"{home}/.nvm/versions/node/v20/bin:{home}/bin:/usr/bin"
    found = headless_for(scope(), path, extra_home=str(home), tmp_root=tmp_path)
    real, node = Path(os.path.realpath(home)), Path(os.path.realpath(home)) / ".nvm/versions/node/v20"
    assert node / "bin" in found.read_allow and node / "lib" in found.read_allow and node / "share" in found.read_allow  # the entry and its library folders
    assert node not in found.read_allow, "the install prefix itself is not read back in (it may hold credentials or settings)"
    assert real / "bin" in found.read_allow and real / "lib" not in found.read_allow  # a bin directly under home: itself, never the whole home
    assert real not in found.read_allow and Path("/usr") not in found.read_allow


@pytest.mark.parametrize("tool_home", [".cargo", ".docker", ".local", ".config"])
def test_a_tool_folder_on_path_does_not_open_its_credentials(tmp_path: Path, tool_home: str) -> None:
    home = tmp_path / "fakehome"
    (home / tool_home / "bin").mkdir(parents=True)
    found = headless_for(scope(), f"{home}/{tool_home}/bin", extra_home=str(home), tmp_root=tmp_path)
    folder = Path(os.path.realpath(home)) / tool_home
    assert folder not in found.read_allow
    text = profile_for(scope(replace(fence(), homes=(Path(os.path.realpath(home)),), read_allow=found.read_allow)), Path("/scratch"))
    for rule in (f'(subpath "{folder.parent}/.config")', f'(subpath "{folder.parent}/.docker")', f'(subpath "{folder.parent}/.ssh")'):
        assert any(ln.startswith("(deny file-read*") and rule in ln for ln in lines(text)), rule
    last = last_at(text, '(deny file-read* (require-all (subpath "' + str(folder.parent) + '") (regex #"/(credentials')
    assert last > last_at(text, f'(allow file-read* (subpath "{folder}/bin"))')


def test_a_path_entry_that_is_a_live_folder_is_not_allowed_back(tmp_path: Path) -> None:
    home = tmp_path / "fakehome"
    (home / ".margin/bin").mkdir(parents=True)
    found = headless_for(scope(), f"{home}/.margin/bin", extra_home=str(home), tmp_root=tmp_path)
    assert not any("/.margin" in str(p) for p in found.read_allow)


def test_git_dirs_are_the_writable_folders_that_hold_a_git_folder(tmp_path: Path) -> None:
    repo, plain = tmp_path / "repo", tmp_path / "plain"
    (repo / ".git").mkdir(parents=True)
    plain.mkdir()
    found = headless_for(replace(scope(), writable=(repo, plain)), "", tmp_root=tmp_path)
    assert found.git_dirs == (repo,)


# ---- the environment -------------------------------------------------------------------------------------------------------------------

def test_the_environment_is_an_allowlist(tmp_path: Path) -> None:
    base = {"PATH": "/usr/bin", "USER": "u", "LOGNAME": "u", "LANG": "en_US.UTF-8", "FAKE_TOKEN": "s3cret", "GITHUB_TOKEN": "t", "SSH_AUTH_SOCK": "/x", "HOME": "/Users/real",
            "AWS_SECRET_ACCESS_KEY": "k", "DYLD_INSERT_LIBRARIES": "/x"}
    env = headless_env(tmp_path, base, "abc123")
    assert "FAKE_TOKEN" not in env and "s3cret" not in "".join(env.values())
    assert set(env) <= {"PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "SHELL", "NO_COLOR", "CI", "TMPDIR", "MARGIN_FENCE_RUN",
                        "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_TERMINAL_PROMPT", "GIT_ASKPASS", "SSH_ASKPASS", "GIT_SSH_COMMAND", "GIT_AUTHOR_NAME",
                        "GIT_COMMITTER_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"}
    assert env["PATH"].endswith("/usr/bin") and env["USER"] == "u" and env["LANG"] == "en_US.UTF-8"
    assert env["HOME"] == str(tmp_path / "home") and env["TMPDIR"] == str(tmp_path) and env["MARGIN_FENCE_RUN"] == "abc123"
    assert env["TERM"] == "dumb" and env["SHELL"] == "/bin/zsh" and env["NO_COLOR"] == "1" and env["CI"] == "1"
    assert env["GIT_CONFIG_NOSYSTEM"] == "1" and env["GIT_CONFIG_GLOBAL"] == "/dev/null" and env["GIT_TERMINAL_PROMPT"] == "0"
    assert env["GIT_ASKPASS"] == "/usr/bin/false" and env["SSH_ASKPASS"] == "/usr/bin/false" and env["GIT_SSH_COMMAND"] == "/usr/bin/false"
    assert env["GIT_AUTHOR_NAME"] == env["GIT_COMMITTER_NAME"] == "margin-cli model"
    assert env["GIT_AUTHOR_EMAIL"] == env["GIT_COMMITTER_EMAIL"] == "model@margin-cli.invalid"


def test_a_missing_path_is_the_system_default(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fh, "DEVELOPER_BINS", ())
    assert headless_env(tmp_path, {}, "m")["PATH"] == "/usr/bin:/bin:/usr/sbin:/sbin"


def test_the_real_developer_tools_come_first_so_the_xcrun_shim_is_not_needed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    dev = tmp_path / "dev-bin"
    dev.mkdir()
    monkeypatch.setattr(fh, "DEVELOPER_BINS", (str(tmp_path / "absent"), str(dev)))
    assert headless_env(tmp_path, {"PATH": "/usr/bin"}, "m")["PATH"] == f"{dev}:/usr/bin"


# ---- the sweep -------------------------------------------------------------------------------------------------------------------------

PYTHONS = ("/Library/Frameworks/Python.framework/Versions/3.12/bin/python3", "/opt/homebrew/bin/python3", "/usr/bin/python3")  # programs whose environment `ps` shows (not every one does)


def _sleeper(marker: str | None, python: str = "/usr/bin/python3") -> subprocess.Popen[bytes]:
    env = {"PATH": "/usr/bin:/bin"} | ({"MARGIN_FENCE_RUN": marker} if marker else {})
    return subprocess.Popen([python, "-c", "import time; time.sleep(30)"], env=env, start_new_session=True)


def _dead(proc: subprocess.Popen[bytes]) -> bool:
    try:
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        return False
    return True


def _wait_for_environment(marker: str) -> bool:
    """Does `ps` show the marker in some process's environment (it does not for every program, and not before a launcher has exec'd)? Polls a few seconds."""
    for _ in range(30):
        listing = subprocess.run(["/bin/ps", "-axeww", "-o", "pid=,command="], capture_output=True, text=True, check=False).stdout
        if f"MARGIN_FENCE_RUN={marker}" in listing:
            return True
        time.sleep(0.1)
    return False


def test_sweep_kills_only_processes_that_carry_its_marker() -> None:
    """The environment net, with a program whose environment `ps` shows (the probe net is tested with real sandboxes in test_shell_headless_system.py)."""
    for python in (p for p in PYTHONS if os.access(p, os.X_OK)):
        mine, other_marker, bare = _sleeper("sweep-mine-0001", python), _sleeper("sweep-other-0002", python), _sleeper(None, python)
        try:
            if not _wait_for_environment("sweep-mine-0001"):
                continue
            assert sweep("sweep-mine-0001") >= 1
            assert _dead(mine)
            assert other_marker.poll() is None and bare.poll() is None
            return
        finally:
            for proc in (mine, other_marker, bare):
                if proc.poll() is None:
                    os.kill(proc.pid, signal.SIGKILL)
                proc.wait()
    pytest.skip("no installed python shows its environment in ps on this machine")


def test_sweep_refuses_a_short_or_odd_marker_and_never_kills_itself() -> None:
    bystander = _sleeper("x")
    try:
        time.sleep(0.2)
        assert sweep("") == 0 and sweep("x") == 0 and sweep("a b") == 0
        assert bystander.poll() is None
    finally:
        os.kill(bystander.pid, signal.SIGKILL)
        bystander.wait()


# ---- routes ----------------------------------------------------------------------------------------------------------------------------

@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _serve(world: World, headless: bool, monkeypatch: pytest.MonkeyPatch) -> tuple[StoreHTTPServer, int, str]:
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w" if conv == "a" else None)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home, headless_shell=headless)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_port
    token = json.load(LOCAL.open(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
    return server, port, token


def _get(port: int, path: str, headers: dict[str, str]) -> tuple[int, dict[str, object]]:
    try:
        with LOCAL.open(urllib.request.Request(f"http://127.0.0.1:{port}{path}", headers=headers)) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as err:
        return err.code, json.load(err)


@pytest.mark.parametrize("headless", [True, False])
def test_mode_route_says_whether_the_store_is_headless(world: World, headless: bool, monkeypatch: pytest.MonkeyPatch) -> None:
    server, port, token = _serve(world, headless, monkeypatch)
    try:
        assert _get(port, "/api/shell/mode", {"x-margin-ui": token}) == (200, {"available": True, "headless": headless, "grants": [], "survivorReport": headless})
        assert _get(port, "/api/shell/mode", {})[0] == 403  # the page token gates it
        assert _get(port, "/api/shell/mode", {"x-margin-ui": token, "x-margin-access": "read"})[0] == 403  # refused on the read channel
    finally:
        server.shutdown()
        server.server_close()


def test_mode_route_reports_an_unavailable_fence(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    server, port, token = _serve(world, True, monkeypatch)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: False)
    try:
        assert _get(port, "/api/shell/mode", {"x-margin-ui": token}) == (200, {"available": False, "headless": True, "grants": [], "survivorReport": True})
    finally:
        server.shutdown()
        server.server_close()


def test_mode_says_unavailable_when_a_headless_command_cannot_run(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    monkeypatch.setattr(shell_routes, "headless_available", lambda: False)
    assert shell_routes.mode(True) == (200, {"available": False, "headless": True, "grants": [], "survivorReport": True})
    assert shell_routes.mode(False) == (200, {"available": True, "headless": False, "grants": [], "survivorReport": False})  # app mode never asks the headless question


def test_mode_asks_the_headless_question_only_in_headless_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[bool] = []
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    monkeypatch.setattr(shell_routes, "headless_available", lambda: asked.append(True) or True)
    shell_routes.mode(False)
    assert asked == []
    assert shell_routes.mode(True) == (200, {"available": True, "headless": True, "grants": [], "survivorReport": True}) and asked == [True]


def _prepare(world: World, *, headless: bool, own_mac: OwnMac) -> shell_routes.Prepared:
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w")
    ready = shell_routes.prepare({"command": "echo hi"}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=world.elsewhere, once=[],
                                 own_mac=own_mac, headless=headless)
    assert isinstance(ready, shell_routes.Prepared)
    return ready


def test_prepare_forces_the_switches_off_and_builds_the_fence_in_headless(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    ready = _prepare(world, headless=True, own_mac=ALL_ON)
    assert ready.scope.own_mac == OwnMac() and ready.scope.headless is not None
    assert ready.timeout == 120  # the standard limits, not the "run longer" ones
    assert Path(os.path.realpath(REAL_HOME)) in ready.scope.headless.homes
    assert Path(os.path.realpath(world.elsewhere)) in ready.scope.headless.read_allow


def test_prepare_in_app_mode_is_untouched(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    ready = _prepare(world, headless=False, own_mac=ALL_ON)
    assert ready.scope.own_mac == ALL_ON and ready.scope.headless is None


def test_network_rules_are_untouched() -> None:
    assert network_rules(OwnMac(), (8124,))[0] == "(deny network-outbound (remote unix-socket))"


# ---- the sweep's two probes (a fake sandbox_check: nothing real is asked, nothing is killed) -------------------------------------------------

class FakeWorld:
    """pid -> (refuses the probe, refuses the ok file). A process under THIS command's profile refuses the probe and allows the ok file."""

    def __init__(self, table: dict[int, tuple[bool, bool]]) -> None:
        self.table, self.killed = table, []

    def check(self, pid: int, op: bytes, kind: int, path: ctypes.c_char_p) -> int:
        refuses_probe, refuses_ok = self.table[pid]
        return int(refuses_probe if path.value is not None and b".fence-run" in path.value else refuses_ok)

    def kill(self, pid: int, sig: int) -> None:
        self.killed.append(pid)


def _swept(table: dict[int, tuple[bool, bool]], tmp_path: Path) -> list[int]:
    (tmp_path / ".fence-run").touch()
    (tmp_path / ".fence-ok").touch()
    world = FakeWorld(table)
    sweep("0123456789abcdef", tmp_path / ".fence-run", check=world.check, pids=lambda: list(table), kill=world.kill)
    return sorted(world.killed)


def test_sweep_kills_only_a_process_under_this_commands_profile(tmp_path: Path) -> None:
    table = {
        1001: (True, False),  # this command's own process: refuses the probe, may read the ok file
        1002: (True, True),  # another sandbox (an app, another headless command): refuses both
        1003: (False, False),  # not sandboxed at all
        1004: (False, True),  # refuses only the ok file: not ours either
    }
    assert _swept(table, tmp_path) == [1001]


def test_sweep_kills_nothing_when_no_process_matches(tmp_path: Path) -> None:
    assert _swept({7: (True, True), 8: (False, False)}, tmp_path) == []


def test_sweep_needs_the_ok_file_to_exist(tmp_path: Path) -> None:
    (tmp_path / ".fence-run").touch()  # no .fence-ok: the sweep cannot tell ours from another sandbox, so it kills nothing
    world = FakeWorld({1: (True, False)})
    assert sweep("0123456789abcdef", tmp_path / ".fence-run", check=world.check, pids=lambda: [1], kill=world.kill) == 0 and world.killed == []


def test_headless_run_is_refused_when_the_sweep_cannot_work(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import chatstore.fence_run as fr
    from chatstore.fence_run import run_fenced

    monkeypatch.setattr(fr, "sweep_available", lambda: False)
    got = run_fenced("echo hi", replace(scope(fence()), cwd=tmp_path, writable=(tmp_path,)), timeout=5, env={"PATH": "/usr/bin:/bin"})
    assert got.exit_code is None and got.fence_refused and "was not run" in got.output and "sweep" in got.output


# ---- sweep until clear: nothing may survive a command ---------------------------------------------------------------------------------------

class Hopper:
    """Fake processes: `alive` is the set under the command's profile; each kill round may start new ones (a fork-hopper that re-forks faster than a scan); `stubborn` never dies."""

    def __init__(self, alive: set[int], hops: int = 0, stubborn: frozenset[int] = frozenset()) -> None:
        self.alive, self.hops, self.stubborn, self.next_pid, self.rounds = set(alive), hops, stubborn, 9000, 0

    def check(self, pid: int, op: bytes, kind: int, path: ctypes.c_char_p) -> int:
        under = pid in self.alive
        return int(under) if path.value is not None and b".fence-run" in path.value else 0  # refuses the probe, may read the ok file

    def pids(self) -> list[int]:
        return sorted(self.alive | {1, 2})

    def kill(self, pid: int, sig: int) -> None:
        if pid not in self.stubborn:
            self.alive.discard(pid)

    def nap(self, seconds: float) -> None:
        self.rounds += 1
        if self.hops > 0:
            self.hops -= 1
            self.next_pid += 1
            self.alive.add(self.next_pid)  # a child created between the scan and the kill


def _until_clear(world: Hopper, tmp_path: Path, deadline: float = 5.0) -> int:
    (tmp_path / ".fence-run").touch()
    (tmp_path / ".fence-ok").touch()
    ticks = iter(range(10_000))
    return sweep_until_clear("0123456789abcdef", tmp_path / ".fence-run", deadline=deadline, check=world.check, pids=world.pids, kill=world.kill,
                             clock=lambda: next(ticks) * 0.01, nap=world.nap)


def test_sweep_until_clear_ends_a_plain_daemon_and_reports_no_survivor(tmp_path: Path) -> None:
    world = Hopper({101, 102})
    assert _until_clear(world, tmp_path) == 0 and world.alive == set()


def test_sweep_until_clear_keeps_going_while_a_fork_hopper_keeps_forking(tmp_path: Path) -> None:
    world = Hopper({101}, hops=6)
    assert _until_clear(world, tmp_path) == 0 and world.alive == set()
    assert world.rounds >= 6, "it rescanned after every kill round until a scan found nothing"


def test_sweep_until_clear_reports_survivors_only_when_the_kill_really_failed(tmp_path: Path) -> None:
    world = Hopper({101, 102}, stubborn=frozenset({102}))
    assert _until_clear(world, tmp_path, deadline=0.5) == 1 and world.alive == {102}


def test_two_empty_scans_are_needed_to_call_it_clear(tmp_path: Path) -> None:
    world = Hopper(set(), hops=1)  # nothing now, but one will appear during the first pause
    assert _until_clear(world, tmp_path) == 0 and world.alive == set() and world.rounds >= 2


# ---- survivors in the answer, the 409 for a poisoned folder, one open folder per headless run ----------------------------------------------------

def test_the_answer_carries_survivors_only_in_headless_mode() -> None:
    from chatstore.fence_run import ShellResult

    assert shell_routes.answer_of(ShellResult(0, "x", False, False, 0.1, 0), "echo")["survivors"] == 0
    assert shell_routes.answer_of(ShellResult(0, "x", False, False, 0.1, 2), "echo")["survivors"] == 2
    assert "survivors" not in shell_routes.answer_of(ShellResult(0, "x", False, False, 0.1), "echo")  # the app's reply is byte-identical


def test_a_folder_with_a_survivor_is_refused_with_409_until_the_store_restarts(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    monkeypatch.setattr(fh, "_POISONED", set())
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w")
    args = {"conv": "a", "dirs": dirs, "data_dir": world.data, "home": world.home, "opened": world.elsewhere, "once": []}
    assert isinstance(shell_routes.prepare({"command": "echo hi"}, headless=True, **args), shell_routes.Prepared)
    fh.poison(world.elsewhere)
    assert shell_routes.prepare({"command": "echo hi"}, headless=True, **args) == (409, {"error": "a process from an earlier command is still running"})
    assert isinstance(shell_routes.prepare({"command": "echo hi"}, headless=False, **args), shell_routes.Prepared)  # the app's fence has no such rule


def test_headless_refuses_a_second_folder_but_always_accepts_a_clear(world: World, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import http.client

    from chatstore.workspace import WorkspaceFile

    def call(port: int, token: str, body: dict[str, object | None]) -> tuple[int, dict[str, object]]:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        conn.request("POST", "/api/workspace", json.dumps(body), {"content-type": "application/json", "x-margin-ui": token})
        response = conn.getresponse()
        return response.status, json.loads(response.read())

    for headless in (True, False):
        dirs = ChatDirs.at(world.data)
        server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home, headless_shell=headless,
                             workspace_file=tmp_path / f"ws-{headless}.json")
        assert isinstance(WorkspaceFile(tmp_path / f"ws-{headless}.json"), WorkspaceFile)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = server.server_port
        token = json.load(LOCAL.open(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
        try:
            first, second = tmp_path / f"a{headless}", tmp_path / f"b{headless}"
            first.mkdir()
            second.mkdir()
            assert call(port, token, {"path": str(first)})[0] == 200
            status, answer = call(port, token, {"path": str(second)})
            assert (status == 409 and "already open" in str(answer["error"])) if headless else status == 200  # app mode unchanged
            assert call(port, token, {"path": None}) == (200, {"path": None})  # a clear always works
            assert call(port, token, {"path": str(second)})[0] == 200
        finally:
            server.shutdown()
            server.server_close()


def test_nested_git_folders_and_gitmodules_are_write_refused_below_every_working_folder() -> None:
    text = profile_for(scope(replace(fence(), writable=(Path("/proj/work"),))), Path("/scratch"))
    assert '(deny file-write* (regex #"^/proj/work/.+/\\.git(/|$)"))' in lines(text)
    assert '(deny file-write* (regex #"^/proj/work/(.+/)?\\.gitmodules$"))' in lines(text)
    assert not any("nested" in ln or "/.+/\\.git" in ln for ln in lines(profile_for(scope(headless=None), Path("/scratch"))))  # app mode has none


def test_the_done_line_carries_nested_only_in_headless_mode() -> None:
    from chatstore.fence_run import ShellResult

    assert shell_routes.answer_of(ShellResult(0, "x", False, False, 0.1, 0, True), "echo")["nested"] is True
    assert shell_routes.answer_of(ShellResult(0, "x", False, False, 0.1, 0, False), "echo")["nested"] is False
    assert "nested" not in shell_routes.answer_of(ShellResult(0, "x", False, False, 0.1), "echo")


# ---- the newest-pid probe (a fake sandbox_check and a fake process list: nothing real is asked) ------------------------------------------------

def _probe(tmp_path: Path, under: set[int], top: int) -> bool:
    (tmp_path / ".fence-run").touch()
    (tmp_path / ".fence-ok").touch()

    def check(pid: int, op: bytes, kind: int, path: ctypes.c_char_p) -> int:
        return int(pid in under) if path.value is not None and b".fence-run" in path.value else 0

    ticks = iter(range(10_000))
    return fh.newest_pid_probe(tmp_path / ".fence-run", check=check, listpids=lambda: [top, top - 1, 7], seconds=0.05, clock=lambda: next(ticks) * 0.01)


def test_the_newest_pid_probe_finds_a_process_born_near_the_newest_pid(tmp_path: Path) -> None:
    assert _probe(tmp_path, {520}, top=500) and _probe(tmp_path, {440}, top=500) and _probe(tmp_path, {501}, top=500)


def test_the_newest_pid_probe_ignores_pids_far_from_the_newest(tmp_path: Path) -> None:
    assert not _probe(tmp_path, {700, 100}, top=500)


def test_the_newest_pid_probe_wraps_around_the_end_of_the_id_space(tmp_path: Path) -> None:
    assert _probe(tmp_path, {5}, top=99_990) and _probe(tmp_path, {99_999, 1}, top=3)


def test_the_newest_pid_probe_uses_the_first_listed_pid_not_the_largest(tmp_path: Path) -> None:
    assert _probe(tmp_path, {20}, top=10)  # the list is [10, 9, 7]: the largest listed is 10 too, but a wrapped list would have a big id elsewhere
    (tmp_path / ".fence-run").touch()
    (tmp_path / ".fence-ok").touch()
    ticks = iter(range(10_000))
    hit = fh.newest_pid_probe(tmp_path / ".fence-run", check=lambda pid, op, kind, path: int(pid == 20 and b".fence-run" in (path.value or b"")), listpids=lambda: [10, 99_000, 9],
                              seconds=0.05, clock=lambda: next(ticks) * 0.01)
    assert hit, "the newest id is the first one listed, whatever the others are"


def test_the_newest_pid_probe_needs_both_probe_files(tmp_path: Path) -> None:
    (tmp_path / ".fence-run").touch()
    assert not fh.newest_pid_probe(tmp_path / ".fence-run", check=lambda *a: 1, listpids=lambda: [5], seconds=0.05)


class _Live:
    def __init__(self, empty_after: int) -> None:
        self.calls, self.empty_after = 0, empty_after

    def empty(self, wait: float = 0.0) -> bool:
        self.calls += 1
        return self.calls > self.empty_after


def test_the_group_is_never_signalled_again_once_it_is_known_gone(tmp_path: Path) -> None:
    import chatstore.fence_run as fr

    (tmp_path / ".fence-run").touch()
    calls: list[int] = []

    def killpg(pid: int, sig: int) -> None:
        calls.append(pid)
        raise ProcessLookupError

    ended = fr._end_everything(4242, _Live(empty_after=3), "0123456789abcdef", tmp_path / ".fence-run", killpg=killpg)
    assert ended.cleared and ended.group_gone and calls == [4242], "one ESRCH ends the group kills: the id could belong to someone else now"


def test_a_group_that_is_still_there_keeps_being_killed(tmp_path: Path) -> None:
    import chatstore.fence_run as fr

    (tmp_path / ".fence-run").touch()
    calls: list[int] = []
    ended = fr._end_everything(4242, _Live(empty_after=1), "0123456789abcdef", tmp_path / ".fence-run", killpg=lambda pid, sig: calls.append(pid))
    assert ended.cleared and not ended.group_gone and len(calls) >= 200
