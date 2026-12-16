"""C-422 Slice 1: the network, socket, Apple Event and launch rules as TEXT (fence_profile.network_rules), for the fenced shell and llama-server's own profile.

SBPL takes the last matching rule, so these tests are about ORDER as much as content: every carve-out deny must come after the allow it carves out of."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

from chatstore.fence_profile import ProfileError, network_rules
from chatstore.llama_profile import llama_profile, main
from chatstore.local_access import OwnMac

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
LOCAL = '(deny network-outbound (remote ip "localhost:*"))'
SOCKETS = "(deny network-outbound (remote unix-socket))"
ALLOW_SOCKETS = "(allow network-outbound (remote unix-socket))"
AE = "(deny appleevent-send)"
LSOPEN = "(deny lsopen)"
LS_MACH = '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))'
SINGLETON = '(deny network-outbound (remote unix-socket (path-regex #".*/[sS][iI][nN][gG][lL][eE][tT][oO][nN][sS][oO][cC][kK][eE][tT]$")))'


def test_everything_off_is_what_the_fence_always_had_plus_the_never_lifted_rules() -> None:
    assert network_rules(OwnMac(), ()) == [
        SOCKETS,
        '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
        LOCAL, AE, LSOPEN, LS_MACH,
        SINGLETON,
    ]


@pytest.mark.parametrize(
    ("switch", "gone"),
    [("shell_local", [LOCAL]), ("shell_apple_events", [AE]), ("shell_launch", [LSOPEN, LS_MACH])],
)
def test_each_switch_lifts_its_own_rules_and_no_others(switch: str, gone: list[str]) -> None:
    rules = network_rules(OwnMac(**{switch: True}), ())
    base = network_rules(OwnMac(), ())
    assert [r for r in base if r not in rules] == gone
    assert [r for r in rules if r not in base] == []


def test_sockets_on_allows_every_socket_and_then_refuses_the_single_instance_one() -> None:
    rules = network_rules(OwnMac(shell_sockets=True), ())
    assert rules.index(SOCKETS) < rules.index(ALLOW_SOCKETS) < rules.index(SINGLETON), "the carve-out deny must be AFTER the allow"
    assert rules[-1] == SINGLETON


def test_the_other_switches_do_not_touch_sockets_or_the_limits_flag() -> None:
    rules = network_rules(OwnMac(shell_local=True, shell_launch=True, shell_apple_events=True, shell_long_runs=True, browser_local=True), ())
    assert ALLOW_SOCKETS not in rules and SOCKETS in rules


def test_margin_ports_are_denied_last_with_every_switch_on_and_with_none() -> None:
    for own in (OwnMac(), OwnMac(True, True, True, True, True, True)):
        rules = network_rules(own, [8123, 8124, 6026, 8123])
        ports = [r for r in rules if r.startswith('(deny network-outbound (remote ip "*:')]
        assert ports == [f'(deny network-outbound (remote ip "*:{p}"))' for p in (8123, 8124, 6026)], "each port once, in order"
        first_port = rules.index(ports[0])
        for earlier in (SOCKETS, ALLOW_SOCKETS, LOCAL, AE, LSOPEN):
            if earlier in rules:
                assert rules.index(earlier) < first_port
        assert rules[-1] == SINGLETON


@pytest.mark.parametrize("bad", [0, -1, 65536, 99999, True, "8123", 8123.5, None])
def test_a_port_that_is_not_a_port_is_refused_never_written(bad: object) -> None:
    with pytest.raises(ProfileError):
        network_rules(OwnMac(), [bad])  # nothing but an int in range ever reaches the profile text


HOME, DATA = Path("/Volumes/Data/me"), Path("/Volumes/Data/me/.margin")


def test_llama_servers_profile_uses_the_same_rules_and_ports() -> None:
    off = llama_profile(data_dir=DATA, aliases=[], code_dirs=[], home=HOME, margin_ports=[8123, 8124])
    on = llama_profile(data_dir=DATA, aliases=[], code_dirs=[], home=HOME, own_mac=OwnMac(True, True, True, True, True, True), margin_ports=[8123, 8124])
    for line in (LOCAL, AE, LSOPEN, LS_MACH, SOCKETS):
        assert line in off.splitlines()
    for line in (LOCAL, AE, LSOPEN, LS_MACH):
        assert line not in on.splitlines()
    for text in (off, on):
        assert '(deny network-outbound (remote ip "*:8123"))' in text and SINGLETON in text
    assert on.index(ALLOW_SOCKETS) < on.index(SINGLETON)


def test_main_reads_the_switches_from_the_settings_file_and_adds_the_fixed_ports(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    prefs = tmp_path / "prefs.json"
    prefs.write_text(json.dumps({"Margin.config": json.dumps({"ownMacShellLocal": True, "ownMacShellLaunch": False})}))
    data = tmp_path / "data"
    (data / "local-access").mkdir(parents=True)
    (data / "local-access" / "desktop-ports.json").write_text(json.dumps({"proxy": 51111}))
    argv = ["--print", "--data-dir", str(data), "--home", str(tmp_path / "home"), "--own-mac-prefs", str(prefs), "--margin-port", "9001"]
    assert main(argv) == 0
    lines = capsys.readouterr().out.splitlines()
    assert LOCAL not in lines and LSOPEN in lines  # the file says local on, launch off; the rest take the default
    assert AE not in lines and ALLOW_SOCKETS in lines
    for port in (8123, 8124, 6026, 9001, 51111):
        assert f'(deny network-outbound (remote ip "*:{port}"))' in lines


def test_main_without_the_flag_or_with_an_unreadable_file_keeps_everything_closed(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    base = ["--print", "--data-dir", str(tmp_path / "data"), "--home", str(tmp_path / "home")]
    broken = tmp_path / "prefs.json"
    broken.write_text("{nope")
    for extra in ([], ["--own-mac-prefs", str(broken)]):
        assert main([*base, *extra]) == 0
        lines = capsys.readouterr().out.splitlines()
        assert {LOCAL, AE, LSOPEN, SOCKETS} <= set(lines) and ALLOW_SOCKETS not in lines


def test_main_with_no_settings_file_yet_is_a_fresh_install_and_takes_the_default(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--print", "--data-dir", str(tmp_path / "data"), "--home", str(tmp_path / "home"), "--own-mac-prefs", str(tmp_path / "none.json")]) == 0
    lines = capsys.readouterr().out.splitlines()
    assert LOCAL not in lines and AE not in lines and LSOPEN not in lines and ALLOW_SOCKETS in lines


@pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="sandbox-exec is missing")
def test_the_rules_are_valid_sandbox_syntax_in_every_combination() -> None:
    for own in (OwnMac(), OwnMac(True, True, True, True, True, True), OwnMac(shell_sockets=True), OwnMac(shell_local=True, shell_launch=True)):
        profile = "(version 1)\n(allow default)\n" + "\n".join(network_rules(own, [8123, 6026])) + "\n"
        done = subprocess.run([SANDBOX_EXEC, "-p", profile, "/usr/bin/true"], capture_output=True, text=True, check=False)
        assert done.returncode == 0, done.stderr
