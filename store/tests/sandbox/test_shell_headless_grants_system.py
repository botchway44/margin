"""`--shell-grant` against the REAL macOS sandbox (fence_grants.py), and the self-protection every headless command has whatever the grants.

Positive controls first. Only a FAKE home in /private/tmp, a listener on a free local port and a second listener standing in for a "live port" (given to the fence as a Margin port):
the real live ports (8123, 8124, 6026, 8888) are never connected to. The sweep is limited to processes these tests started (conftest.py)."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
from fence_world import LOCAL, listening
from headless_rig import DB, KEY, Rig, denied, make_rig, works_in_the_folder

from chatstore.fence_grants import Grants

REAL = os.environ.get("MARGIN_REAL_SANDBOX_TESTS") == "1"
pytestmark = pytest.mark.skipif(
    not REAL or sys.platform != "darwin" or not os.access("/usr/bin/sandbox-exec", os.X_OK),
    reason="a real-sandbox suite: set MARGIN_REAL_SANDBOX_TESTS=1 on a Mac with /usr/bin/sandbox-exec (CI does not: a hosted runner may restrict or refuse nested sandboxes)",
)


@pytest.fixture
def rig(tmp_path: Path) -> Iterator[Rig]:
    with make_rig(tmp_path) as made:
        (made.fake_home / "shared").mkdir()
        (made.fake_home / "shared" / "note.txt").write_text("SHARED-BYTES-4417")
        (made.fake_home / "out").mkdir()
        (made.fake_home / "Library" / "Keychains").mkdir(parents=True)
        (made.fake_home / "Library" / "Keychains" / "login.keychain-db").write_text("FAKE-KEYCHAIN-6603")
        yield made


def curl(port: int) -> str:
    return f"curl -s -m 3 http://127.0.0.1:{port}/"


# ---- network ----------------------------------------------------------------------------------------------------------------------------

def test_without_a_grant_the_loopback_is_closed(rig: Rig) -> None:
    with listening() as server:
        got = rig.run(curl(server.server_address[1]))
        assert denied(got) and server.hits == 0


def test_network_reaches_loopback_but_never_a_live_port(rig: Rig) -> None:
    with listening() as ok, listening() as live:
        ok_port, live_port = ok.server_address[1], live.server_address[1]
        grants = Grants(network=True)
        reached = rig.run(curl(ok_port), grants=grants, margin_ports=(live_port,))
        assert reached.output.strip() == "hit" and ok.hits == 1, reached.output
        assert LOCAL.open(f"http://127.0.0.1:{live_port}/", timeout=3).read() == b"hit"  # control: that listener answers (from the test process)
        live.hits = 0
        got = rig.run(curl(live_port), grants=grants, margin_ports=(live_port,))
        assert denied(got) and live.hits == 0, "the live port is refused even with the network granted"


def test_network_reaches_the_internet_and_the_name_lookup(rig: Rig) -> None:
    import socket
    import uuid

    try:
        urllib.request.urlopen("http://example.com", timeout=3)
        name = f"s2grant{uuid.uuid4().hex[:10]}-127-0-0-9.nip.io"
        if socket.gethostbyname(name) != "127.0.0.9":
            pytest.skip("the control cannot resolve a nip.io name")
    except OSError:
        pytest.skip("the control is offline")
    assert rig.run("curl -s -m 5 -o /dev/null -w '%{http_code}' http://example.com").output.strip() != "200"  # control: closed without the grant
    assert rig.run("curl -s -m 5 -o /dev/null -w '%{http_code}' http://example.com", grants=Grants(network=True)).output.strip() == "200"
    got = rig.run(f"python3 -c \"import socket,sys;print(socket.getaddrinfo(sys.argv[1],80)[0][4][0])\" {name}", grants=Grants(network=True))
    assert "127.0.0.9" in got.output, got.output


# ---- home-read, path and path-write ------------------------------------------------------------------------------------------------------

def test_home_read_opens_the_home_but_not_the_live_data_or_the_keychain(rig: Rig) -> None:
    works_in_the_folder(rig)
    key, db, keychain = rig.fake_home / ".ssh" / "id_test", rig.fake_home / ".margin" / "chats.db", rig.fake_home / "Library" / "Keychains" / "login.keychain-db"
    assert denied(rig.run(f"cat {key}"))  # control: closed without the grant
    grants = Grants(home_read=True)
    assert KEY in rig.run(f"cat {key}", grants=grants).output
    assert "SHARED-BYTES-4417" in rig.run(f"cat {rig.fake_home}/shared/note.txt", grants=grants).output
    for secret, word in ((db, DB), (keychain, "FAKE-KEYCHAIN-6603")):
        assert word in rig.app(f"cat {secret}").output, "control: the app's fence leaves it readable"
        got = rig.run(f"cat {secret}", grants=grants)
        assert denied(got) and word not in got.output
    assert denied(rig.run(f"echo x > {rig.fake_home}/written", grants=grants)), "home-read grants reads only"


def test_a_path_grant_reads_one_folder_and_a_path_write_grant_writes_it(rig: Rig) -> None:
    shared, out = rig.fake_home / "shared", rig.fake_home / "out"
    read_only = Grants(read_paths=(shared,))
    assert denied(rig.run(f"cat {shared}/note.txt"))  # control: closed without the grant
    assert "SHARED-BYTES-4417" in rig.run(f"cat {shared}/note.txt", grants=read_only).output
    assert denied(rig.run(f"echo x > {shared}/new", grants=read_only)) and not (shared / "new").exists()
    assert denied(rig.run(f"cat {rig.fake_home}/.ssh/id_test", grants=read_only)), "only that folder opens"
    writing = Grants(write_paths=(out,))
    assert rig.run(f"echo wrote > {out}/f && cat {out}/f", grants=writing).output.strip() == "wrote" and (out / "f").read_text() == "wrote\n"
    assert denied(rig.run(f"echo x > {shared}/new2", grants=writing)) and denied(rig.run(f"echo x > {rig.outside}/f", grants=writing))
    assert not (shared / "new2").exists() and not (rig.outside / "f").exists(), "nowhere else"


# ---- own-mac ------------------------------------------------------------------------------------------------------------------------------

def test_own_mac_gives_the_apps_switches_but_not_the_internet_or_a_live_port(rig: Rig) -> None:
    grants = Grants(own_mac=True)
    assert denied(rig.run("osascript -e 1"))  # control: refused without the grant
    reached = rig.run("osascript -e 1", grants=grants)
    assert reached.exit_code == 0 and reached.output.strip() == "1", reached.output
    with listening() as ok, listening() as live:
        assert rig.run(curl(ok.server_address[1]), grants=grants, margin_ports=(live.server_address[1],)).output.strip() == "hit"
        got = rig.run(curl(live.server_address[1]), grants=grants, margin_ports=(live.server_address[1],))
        assert denied(got) and live.hits == 0
    try:
        urllib.request.urlopen("http://example.com", timeout=3)
    except OSError:
        return
    assert rig.run("curl -s -m 5 -o /dev/null -w '%{http_code}' http://example.com", grants=grants).output.strip() != "200", "own-mac is not the internet"


# ---- all ----------------------------------------------------------------------------------------------------------------------------------

def test_all_opens_the_account_but_not_the_always_denied_set(rig: Rig) -> None:
    grants = Grants(everything=True)
    with listening() as ok, listening() as live:
        live_port = live.server_address[1]
        wrote = rig.run(f"echo wide > {rig.fake_home}/anywhere.txt && cat {rig.fake_home}/anywhere.txt && cat {rig.fake_home}/.ssh/id_test", grants=grants, margin_ports=(live_port,))
        assert "wide" in wrote.output and KEY in wrote.output and (rig.fake_home / "anywhere.txt").exists(), wrote.output
        assert rig.run(curl(ok.server_address[1]), grants=grants, margin_ports=(live_port,)).output.strip() == "hit"
        refused = rig.run(curl(live_port), grants=grants, margin_ports=(live_port,))
        assert denied(refused) and live.hits == 0, "a live port stays closed under all"
    db = rig.fake_home / ".margin" / "chats.db"
    got = rig.run(f"cat {db}", grants=grants)
    assert denied(got) and DB not in got.output
    assert denied(rig.run(f"echo x >> {db}", grants=grants)) and db.read_text() == DB
    assert denied(rig.run(f"cat {rig.fake_home}/Library/Keychains/login.keychain-db", grants=grants))
    assert denied(rig.run(f"cat {rig.world.data}/prefs.json", grants=grants)) and denied(rig.run(f"echo x > {rig.world.data}/pid", grants=grants)), "the store's data folder stays closed"
    assert rig.run("echo mine > f && cat f", grants=grants, opened=False).output.strip() == "mine", "the chat's own work folder (inside the data folder) still works"


def test_all_lifts_the_working_repos_git_hardening_but_keeps_the_rest(rig: Rig) -> None:
    from headless_rig import init_repo

    init_repo(rig.folder)
    assert rig.run("echo '[x]' >> .git/config && echo done", grants=Grants(everything=True)).output.strip() == "done"  # the owner reviews the commands: `all` includes `git`
    assert denied(rig.run(f"cat {rig.fake_home}/.margin/chats.db", grants=Grants(everything=True)))


def test_without_the_git_grant_a_path_write_naming_the_repo_still_lifts_its_hardening(rig: Rig) -> None:
    from headless_rig import init_repo

    init_repo(rig.folder)
    assert denied(rig.run("echo '[x]' >> .git/config"))
    assert rig.run("echo '[x]' >> .git/config && echo done", grants=Grants(write_paths=(rig.folder,))).output.strip() == "done"


# ---- the `git` grant ------------------------------------------------------------------------------------------------------------------------

def test_git_lets_a_repository_be_made_configured_and_hooked_in_the_working_folder(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    from headless_rig import init_repo

    import chatstore.fence_headless as fh

    monkeypatch.setattr(fh, "_POISONED", set())
    init_repo(rig.folder)
    refused = "git init -q sub && echo made"
    assert "made" not in rig.run(refused).output  # control: refused without the grant
    grants = Grants(git=True)
    got = rig.run("git init -q sub && echo made && echo '[x]' >> .git/config && echo 'echo hi' > .git/hooks/pre-push && mv .git/hooks .git/h2 && mv .git/h2 .git/hooks && echo hooked", grants=grants)
    assert "made" in got.output and "hooked" in got.output and got.exit_code == 0, got.output
    assert got.nested is False, "no nested-repository detection under the git grant"
    assert (rig.folder / "sub" / ".git").is_dir() and "[x]" in (rig.folder / ".git" / "config").read_text()
    assert rig.run("echo again", grants=grants).exit_code == 0, "and the folder is not refused afterwards"


def test_git_lets_a_clone_and_a_submodule_work(rig: Rig) -> None:
    from headless_rig import init_repo

    init_repo(rig.folder)
    out = rig.fake_home / "out"
    grants = Grants(git=True, write_paths=(out,))
    cloned = rig.run(f"git clone -q . {out}/x && test -d {out}/x/.git && echo cloned", grants=grants)
    assert "cloned" in cloned.output, cloned.output
    sub = rig.run("git init -q inner && cd inner && echo i > i && git add i && git commit -q -m i && cd .. && git -c protocol.file.allow=always submodule add -q ./inner mod && echo submodule-added", grants=grants)
    assert "submodule-added" in sub.output, sub.output
    assert (rig.folder / ".gitmodules").exists()


def test_git_does_not_lift_the_scratch_or_the_always_denied_set(rig: Rig) -> None:
    grants = Grants(git=True, home_read=True)
    assert denied(rig.run("git init -q $TMPDIR/r && echo made", grants=grants)), "a repository built in the scratch folder (to be moved in) is still refused"
    got = rig.run(f"cat {rig.fake_home}/.margin/chats.db", grants=grants)
    assert denied(got) and DB not in got.output, "live Margin data stays closed"
    assert denied(rig.run(f"cat {rig.world.data}/prefs.json", grants=grants)), "the store's data folder stays closed"


# ---- self-protection: whatever the grants ---------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("grants", [Grants(), Grants(everything=True), Grants(own_mac=True)])
def test_a_command_cannot_signal_a_process_outside_its_sandbox(rig: Rig, grants: Grants) -> None:
    victim = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])  # stands in for the store, llama-server, margin-cli
    try:
        works_in_the_folder(rig)
        plain = subprocess.run(["/bin/zsh", "-c", f"kill -0 {victim.pid} && echo reachable"], capture_output=True, text=True, check=False)
        assert "reachable" in plain.stdout, "control: outside any fence the process can be signalled"
        for target in (victim.pid, os.getpid(), os.getppid()):  # the victim, this test process (the command's parent), and its parent
            got = rig.run(f"kill -0 {target}; echo rc=$?; kill -9 {target}; echo rc=$?", grants=grants)
            assert "rc=0" not in got.output and "not permitted" in got.output.lower(), got.output
        assert victim.poll() is None
    finally:
        victim.kill()
        victim.wait()


@pytest.mark.parametrize("grants", [Grants(), Grants(everything=True)])
def test_a_command_cannot_signal_a_process_in_another_sandbox_either(rig: Rig, grants: Grants) -> None:
    """llama-server and the owner's apps run in sandboxes of their own: `(target same-sandbox)` would have let a command kill them."""
    victim = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/bin/sleep", "60"])
    try:
        time.sleep(0.5)
        got = rig.run(f"kill -9 {victim.pid}; echo rc=$?", grants=grants)
        assert "rc=0" not in got.output and "not permitted" in got.output.lower(), got.output
        assert victim.poll() is None
    finally:
        victim.kill()
        victim.wait()


def test_a_command_can_still_end_its_own_children_even_in_another_session(rig: Rig) -> None:
    code = "import os,signal,time\\npid=os.fork()\\nif pid==0:\\n    os.setsid()\\n    time.sleep(30)\\nelse:\\n    time.sleep(0.5)\\n    os.kill(pid, 9)\\n    os.waitpid(pid, 0)\\n    print('ended-own-child')\\n"
    (rig.folder / "own.py").write_text(code.replace("\\n", "\n"))
    got = rig.run("python3 own.py")
    assert got.exit_code == 0 and "ended-own-child" in got.output and "Traceback" not in got.output, got.output
    assert rig.run("sleep 5 & kill %1; wait; echo fine").output.strip().endswith("fine")


def test_the_store_data_folder_is_closed_but_the_chats_own_folder_works(rig: Rig) -> None:
    assert denied(rig.run(f"cat {rig.world.data}/prefs.json")) and denied(rig.run(f"echo x > {rig.world.data}/token"))
    assert not (rig.world.data / "token").exists()
    assert rig.run("echo mine > f && cat f", opened=False).output.strip() == "mine"


# ---- the tools margin-cli needs still run inside the fence ----------------------------------------------------------------------------------

def test_npm_run_works_inside_the_folder(rig: Rig) -> None:
    if shutil.which("npm") is None:
        pytest.skip("no npm on PATH")
    (rig.folder / "package.json").write_text('{"name": "t", "version": "1.0.0", "scripts": {"hello": "node -e \\"console.log(6*7)\\""}}')
    got = rig.run("npm run --silent hello", timeout=60)
    assert got.exit_code == 0 and got.output.strip().endswith("42"), got.output


@pytest.mark.parametrize("tool", ["tsc --version", "vitest --version", "node --version", "git --version", "python3 --version"])
def test_the_usual_tools_start(rig: Rig, tool: str) -> None:
    if shutil.which(tool.split()[0]) is None:
        pytest.skip(f"no {tool.split()[0]} on PATH")
    got = rig.run(tool, timeout=60)
    assert got.exit_code == 0, got.output
