"""C-422 Slice 1: the six "This is my own Mac" switches, how a value is read (D2), the mirror (D8) and the settings route that rewrites it."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path

import pytest

from chatstore import local_access
from chatstore.local_access import KEYS, LocalAccess, OwnMac, own_mac_from
from chatstore.prefs import Prefs
from chatstore.prefs_routes import change

SIX_ON = OwnMac(True, True, True, True, True, True, False)  # six switches on, the seventh (third-party frames) off: what a person who turned them on has
ALL_TRUE = OwnMac(*([True] * 7))
ALL_OFF = OwnMac()


def stored(config: object) -> dict[str, str]:
    return {local_access.CONFIG_KEY: json.dumps(config)}


def test_the_default_is_pinned_and_is_off_for_a_new_install() -> None:
    """C-510: a new install starts with every switch off. Flipping this constant is a decision: this test is what makes it a visible one."""
    assert local_access.OWN_MAC_DEFAULT is False


def test_keys_match_the_fields_in_order() -> None:
    assert KEYS == ("ownMacBrowserLocal", "ownMacShellLocal", "ownMacShellSockets", "ownMacShellLaunch", "ownMacShellAppleEvents", "ownMacShellLongRuns", "ownMacThirdPartyFrames")
    assert len(KEYS) == len(SIX_ON.as_json())


def test_a_fresh_store_or_a_config_without_the_keys_is_off() -> None:
    """C-510: a new install, and an install from before the switches existed that never saved one, has every switch off."""
    assert own_mac_from({}, fresh=True) == ALL_OFF
    assert own_mac_from(stored({})) == ALL_OFF
    assert own_mac_from(stored({"theme": "dark"})) == ALL_OFF


def test_a_missing_key_follows_the_constant(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(local_access, "OWN_MAC_DEFAULT", True)
    assert own_mac_from({}, fresh=True) == SIX_ON
    assert own_mac_from(stored({"ownMacShellLocal": False})) == OwnMac(True, False, True, True, True, True, False)


def test_a_stored_true_stays_true_and_a_stored_false_stays_false() -> None:
    """C-510: the default only fills a missing key; what the person saved is never changed."""
    assert own_mac_from(stored({key: True for key in KEYS[:6]})) == SIX_ON
    assert own_mac_from(stored({"ownMacBrowserLocal": True})) == OwnMac(browser_local=True)  # the others, never saved, are off
    assert own_mac_from(stored({key: False for key in KEYS})) == ALL_OFF


def test_a_boolean_is_the_answer_and_wins_over_the_default() -> None:
    assert own_mac_from(stored({key: False for key in KEYS})) == ALL_OFF
    assert own_mac_from(stored({key: True for key in KEYS[:6]} | {"ownMacShellSockets": False})) == OwnMac(True, True, False, True, True, True, False)
    assert own_mac_from(stored({key: True for key in KEYS})) == ALL_TRUE


@pytest.mark.parametrize("value", ["true", "false", "1", 1, 0, None, [], {}, "", "yes"])
def test_a_present_value_that_is_not_a_boolean_is_off(value: object) -> None:
    """Fail closed (D2): only a missing key takes the default. A mutation that treats a non-boolean as ON fails here."""
    got = own_mac_from(stored({"ownMacShellLocal": value}))
    assert got.shell_local is False
    assert got == ALL_OFF  # the others, never saved, are off too


@pytest.mark.parametrize("raw", ["{not json", "[1, 2]", '"text"', "null", "123"])
def test_a_config_that_is_not_an_object_closes_everything(raw: str) -> None:
    assert own_mac_from({local_access.CONFIG_KEY: raw}) == ALL_OFF


def test_limits_follow_the_long_runs_switch_only() -> None:
    assert OwnMac().limits().max_timeout == 600
    assert OwnMac(shell_long_runs=True).limits().max_timeout == 3600
    assert OwnMac(shell_local=True, shell_launch=True).limits() == OwnMac().limits()


def test_shell_outside_sandbox_is_sockets_launch_or_apple_events() -> None:
    assert not OwnMac(shell_local=True, shell_long_runs=True, browser_local=True).shell_outside_sandbox
    for one in ("shell_sockets", "shell_launch", "shell_apple_events"):
        assert OwnMac(**{one: True}).shell_outside_sandbox


def test_ports_are_the_fixed_ones_plus_phoenix_plus_the_desktops_live_ones(tmp_path: Path) -> None:
    access = LocalAccess(None, tmp_path, (8123, 8124, 9001, 0))
    assert access.ports() == (6026, 8123, 8124, 8888, 9001)
    (tmp_path / "local-access").mkdir()
    (tmp_path / "local-access" / "desktop-ports.json").write_text(json.dumps({"proxy": 51234, "oauth": 51999}))
    assert access.ports() == (6026, 8123, 8124, 8888, 9001, 51234, 51999)


@pytest.mark.parametrize("junk", ["{broken", "[1]", json.dumps({"proxy": "x", "oauth": True, "other": 70000, "neg": -1})])
def test_a_broken_desktop_ports_file_adds_nothing(tmp_path: Path, junk: str) -> None:
    (tmp_path / "local-access").mkdir()
    (tmp_path / "local-access" / "desktop-ports.json").write_text(junk)
    assert LocalAccess(None, tmp_path, (8124,)).ports() == (6026, 8124, 8888)


def test_without_a_settings_file_every_switch_is_off(tmp_path: Path) -> None:
    assert LocalAccess(None, tmp_path).own_mac() == ALL_OFF


def test_the_mirror_is_written_private_and_whole(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    access = LocalAccess(prefs, tmp_path, (8124,))
    access.write_mirror()
    state = tmp_path / "local-access" / "state.json"
    assert json.loads(state.read_text()) == {"switches": ALL_OFF.as_json(), "ports": [6026, 8124, 8888]}
    assert stat.S_IMODE(state.stat().st_mode) == 0o600
    assert stat.S_IMODE(state.parent.stat().st_mode) == 0o700
    assert sorted(os.listdir(state.parent)) == ["state.json"]  # the temporary file is gone: an atomic rename


def test_saving_the_config_rewrites_the_mirror_and_a_flip_is_seen_at_once(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    access = LocalAccess(prefs, tmp_path, (8124,))
    access.write_mirror()
    status, _ = change(prefs, lambda: json.dumps({"key": local_access.CONFIG_KEY, "value": json.dumps({"ownMacShellLocal": False})}).encode(), False, access.write_mirror)
    assert status == 200
    assert access.own_mac().shell_local is False  # read on the next call: no restart
    assert json.loads((tmp_path / "local-access" / "state.json").read_text())["switches"]["shell_local"] is False


def test_importing_settings_also_rewrites_the_mirror(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    access = LocalAccess(prefs, tmp_path)
    items = {local_access.CONFIG_KEY: json.dumps({key: False for key in KEYS})}
    status, _ = change(prefs, lambda: json.dumps({"items": items}).encode(), True, access.write_mirror)
    assert status == 200
    assert json.loads((tmp_path / "local-access" / "state.json").read_text())["switches"] == ALL_OFF.as_json()


def test_a_refused_save_does_not_touch_the_mirror(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    calls: list[int] = []
    status, _ = change(prefs, lambda: b'{"key": "bad key!", "value": "x"}', False, lambda: calls.append(1))
    assert status == 400 and calls == []


def test_the_mirror_is_not_rewritten_when_nothing_changed(tmp_path: Path) -> None:
    access = LocalAccess(Prefs(tmp_path / "prefs.json"), tmp_path)
    access.write_mirror()
    state = tmp_path / "local-access" / "state.json"
    before = state.stat().st_ino
    access.write_mirror()
    assert state.stat().st_ino == before


def test_an_unwritable_mirror_folder_never_raises(tmp_path: Path) -> None:
    blocker = tmp_path / "blocked"
    blocker.write_text("a file where the folder should be")
    LocalAccess(None, blocker).write_mirror()  # no exception


# ---- A1: a store that lost its settings must not come back with every switch on ---------------------------------------------------------------------------------

def test_a_settings_file_with_no_config_means_off_not_the_default() -> None:
    assert own_mac_from({"Margin.other": "x"}) == ALL_OFF
    assert own_mac_from({}) == ALL_OFF


def _access(tmp_path: Path) -> tuple[Prefs, LocalAccess]:
    prefs = Prefs(tmp_path / "prefs.json")
    return prefs, LocalAccess(prefs, tmp_path)


def test_only_a_store_with_no_settings_file_at_all_gets_the_default(tmp_path: Path) -> None:
    _, access = _access(tmp_path)
    assert access.own_mac() == ALL_OFF  # C-510: the default is off


def test_a_corrupt_settings_file_turns_every_switch_off_and_stays_off_after_a_restart(tmp_path: Path) -> None:
    prefs, access = _access(tmp_path)
    prefs.set("Margin.config", json.dumps({key: True for key in KEYS}))
    assert access.own_mac() == ALL_TRUE
    (tmp_path / "prefs.json").write_text("{this is not json")  # the exact reproduction
    assert access.own_mac() == ALL_OFF
    assert prefs.all() == {}  # reading sets the broken file aside (prefs.corrupt-*.json) and the file is gone
    assert not (tmp_path / "prefs.json").exists() and list(tmp_path.glob("prefs.corrupt-*.json"))
    assert access.own_mac() == ALL_OFF, "the file is gone now: it must not look like a first start"
    restarted = LocalAccess(Prefs(tmp_path / "prefs.json"), tmp_path)
    assert restarted.own_mac() == ALL_OFF
    restarted.write_mirror()
    assert json.loads((tmp_path / "local-access" / "state.json").read_text())["switches"] == ALL_OFF.as_json()
    Prefs(tmp_path / "prefs.json").set("Margin.config", json.dumps({"ownMacShellLocal": True}))  # the person saves a config again: it speaks for itself
    assert restarted.own_mac().shell_local is True


def test_removing_margin_config_through_the_settings_route_turns_everything_off(tmp_path: Path) -> None:
    prefs, access = _access(tmp_path)
    prefs.set("Margin.other", "1")
    prefs.set("Margin.config", json.dumps({key: True for key in KEYS}))
    assert access.own_mac() == ALL_TRUE
    status, _ = change(prefs, lambda: json.dumps({"key": local_access.CONFIG_KEY, "value": None}).encode(), False, access.write_mirror)  # POST /api/prefs {"key": "Margin.config", "value": null}
    assert status == 200 and access.own_mac() == ALL_OFF
    assert json.loads((tmp_path / "local-access" / "state.json").read_text())["switches"] == ALL_OFF.as_json()


# ---- A5: ports of helpers that start later ------------------------------------------------------------------------------------------------------------------------

def test_searxng_and_a_helpers_random_port_are_margins_and_reach_the_mirror(tmp_path: Path) -> None:
    access = LocalAccess(Prefs(tmp_path / "prefs.json"), tmp_path, (8123, 8124))
    assert 8888 in access.ports() and 6026 in access.ports()
    access.write_mirror()
    access.add_port(53211)  # the summary model picked a free port
    assert 53211 in access.ports()
    assert 53211 in json.loads((tmp_path / "local-access" / "state.json").read_text())["ports"], "the proxies read it from the mirror"
    access.add_port(0)
    access.add_port(70000)
    assert 0 not in access.ports() and 70000 not in access.ports()


def test_the_summary_model_tells_the_store_its_port_before_it_listens(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from chatstore import ondemand

    told: list[int] = []
    monkeypatch.setattr(ondemand, "free_port", lambda: 54321)
    model = tmp_path / "m.gguf"
    model.write_bytes(b"x")
    server = ondemand.OnDemandServer("/bin/false", str(model), on_port=told.append, extra_args=())
    with pytest.raises(ondemand.SummaryUnavailable):
        server._start()  # (the binary exits at once: only the order matters here)
    assert told == [54321]


def test_a_r4_the_switches_and_the_state_of_the_file_come_from_one_read(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    prefs.set("Margin.config", json.dumps({key: True for key in KEYS}))
    reads: list[int] = []
    real = Prefs._read_status
    monkeypatch.setattr(Prefs, "_read_status", lambda self: (reads.append(1), real(self))[1])
    assert local_access.own_mac_for(prefs) == ALL_TRUE
    assert reads == [1], "one read of the file for both the settings and the file's state"
    (tmp_path / "prefs.json").write_text("{nope")
    assert prefs.snapshot()[1] == "corrupt" and list(tmp_path.glob("prefs.corrupt-*.json"))


# ---- the seventh switch: third-party frames in a local tab (hidden browser), OFF by default ------------------------------------------------------------------------

def test_the_third_party_frames_default_is_its_own_constant_and_is_off() -> None:
    """Pinned: all seven default OFF (C-510); this one has its own constant (a public iframe in a local tab runs where the local-reach key is)."""
    assert local_access.THIRD_PARTY_FRAMES_DEFAULT is False and local_access.OWN_MAC_DEFAULT is False
    assert local_access.default_for("ownMacThirdPartyFrames") is False and local_access.default_for("ownMacShellLocal") is False
    assert own_mac_from({}, fresh=True).third_party_frames is False
    assert own_mac_from(stored({})).third_party_frames is False, "a missing key is OFF"
    assert own_mac_from(stored({"ownMacThirdPartyFrames": True})).third_party_frames is True


@pytest.mark.parametrize("value", ["true", 1, None, "yes", [], {}])
def test_a_third_party_frames_value_that_is_not_a_boolean_is_off(value: object) -> None:
    assert own_mac_from(stored({"ownMacThirdPartyFrames": value})).third_party_frames is False


def test_third_party_frames_is_in_the_mirror_and_off_when_the_settings_are_lost(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    access = LocalAccess(prefs, tmp_path)
    prefs.set("Margin.config", json.dumps({"ownMacThirdPartyFrames": True}))
    access.write_mirror()
    assert json.loads((tmp_path / "local-access" / "state.json").read_text())["switches"]["third_party_frames"] is True
    (tmp_path / "prefs.json").write_text("{broken")
    assert access.own_mac().third_party_frames is False
