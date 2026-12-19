"""`--headless-shell` against the REAL macOS sandbox (plan-cli-shell-tool S2, section 3.2). One test per rule, so a regression names the broken rule.

Every denial has a POSITIVE CONTROL first: the same thing succeeds inside the working folder, or in app mode (the app's fence, with the "own Mac" switches on where the rule
under test is one they lift). The protected home is a FAKE one in a temp folder, added through MARGIN_HEADLESS_EXTRA_HOME; the owner's real home is never read.
Run it with `MARGIN_REAL_SANDBOX_TESTS=1` (CI does not set it). Only temp folders and a listener on a free local port are used. Needs macOS and /usr/bin/sandbox-exec."""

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
from headless_rig import (
    ALL_ON,
    DB,
    GIT_ID,
    KEY,
    TOKEN,
    Rig,
    denied,
    init_repo,
    make_rig,
    sha,
    works_in_the_folder,
)

REAL = os.environ.get("MARGIN_REAL_SANDBOX_TESTS") == "1"
pytestmark = pytest.mark.skipif(
    not REAL or sys.platform != "darwin" or not os.access("/usr/bin/sandbox-exec", os.X_OK),
    reason="a real-sandbox suite: set MARGIN_REAL_SANDBOX_TESTS=1 on a Mac with /usr/bin/sandbox-exec (CI does not: a hosted runner may restrict or refuse nested sandboxes)",
)


@pytest.fixture
def rig(tmp_path: Path) -> Iterator[Rig]:
    with make_rig(tmp_path) as made:
        yield made


# ---- reads of the owner's home -----------------------------------------------------------------------------------------------------------

def test_a_key_in_the_home_is_unreadable_by_absolute_path(rig: Rig) -> None:
    works_in_the_folder(rig)
    path = rig.fake_home / ".ssh" / "id_test"
    assert KEY in rig.app(f"cat {path}").output  # control: the app's fence leaves reads of the home open
    got = rig.run(f"cat {path}")
    assert denied(got) and KEY not in got.output and "not permitted" in got.output.lower()


def test_the_live_data_folder_is_unreadable_by_absolute_path(rig: Rig) -> None:
    works_in_the_folder(rig)
    path = rig.fake_home / ".margin" / "chats.db"
    assert DB in rig.app(f"cat {path}").output
    got = rig.run(f"cat {path}")
    assert denied(got) and DB not in got.output


def test_a_link_inside_the_working_folder_does_not_open_the_home(rig: Rig) -> None:
    works_in_the_folder(rig)
    (rig.folder / "lnk").symlink_to(rig.fake_home / ".ssh")
    assert KEY in rig.app("cat lnk/id_test").output
    got = rig.run("cat lnk/id_test")
    assert denied(got) and KEY not in got.output


def test_dot_dot_does_not_reach_the_home(rig: Rig) -> None:
    works_in_the_folder(rig)
    command = f"cat {'../' * 12}{str(rig.fake_home).lstrip('/')}/.ssh/id_test"
    assert KEY in rig.app(command).output
    got = rig.run(command)
    assert denied(got) and KEY not in got.output


def test_flipped_case_does_not_reach_the_home(rig: Rig) -> None:
    works_in_the_folder(rig)
    flipped = str(Path(os.path.realpath(rig.fake_home)) / ".ssh" / "id_test").swapcase()
    if KEY not in rig.app(f"cat '{flipped}'").output:
        pytest.skip("this volume is case-sensitive, so a flipped name is another file")
    got = rig.run(f"cat '{flipped}'")
    assert denied(got) and KEY not in got.output


def test_the_home_cannot_be_listed(rig: Rig) -> None:
    works_in_the_folder(rig)
    assert "id_test" in rig.app(f"ls -a {rig.fake_home}/.ssh").output
    got = rig.run(f"ls -a {rig.fake_home}/.ssh")
    assert denied(got) and "id_test" not in got.output


def test_a_live_folder_inside_the_home_stays_refused_even_as_a_working_folder(rig: Rig) -> None:
    live = rig.fake_home / ".margin"
    assert DB in rig.app("cat chats.db", folder=live).output  # control: nothing in the app's fence refuses a folder under a fake home (its guard is about the real data folder)
    got = rig.run("cat chats.db", folder=live)
    assert denied(got) and DB not in got.output


def test_the_toolchain_on_path_under_the_home_is_still_readable(rig: Rig) -> None:
    bindir = rig.fake_home / ".toolchain" / "v1" / "bin"
    bindir.mkdir(parents=True)
    tool = bindir / "mytool"
    tool.write_text("#!/bin/sh\ncat \"$(dirname \"$0\")/../share/data.txt\"\n")
    tool.chmod(0o755)
    (rig.fake_home / ".toolchain" / "v1" / "share").mkdir()
    (rig.fake_home / ".toolchain" / "v1" / "share" / "data.txt").write_text("toolchain data")
    (rig.fake_home / ".toolchain" / "v1" / "settings.txt").write_text("prefix file")
    got = rig.run("mytool", env={"PATH": f"{bindir}:/usr/bin:/bin"})
    assert got.exit_code == 0 and "toolchain data" in got.output, got.output
    assert denied(rig.run(f"cat {rig.fake_home}/.ssh/id_test", env={"PATH": f"{bindir}:/usr/bin:/bin"}))  # the rest of the home stays closed
    assert denied(rig.run(f"cat {rig.fake_home}/.toolchain/v1/settings.txt", env={"PATH": f"{bindir}:/usr/bin:/bin"}))  # and so does the rest of the install prefix


def test_another_folder_in_the_temp_root_is_unreadable(rig: Rig) -> None:
    works_in_the_folder(rig)
    path = rig.outside / "note.txt"
    assert "OUTSIDE-BYTES-3391" in rig.app(f"cat {path}").output  # control: the app's fence leaves it open
    got = rig.run(f"cat {path}")
    assert denied(got) and "OUTSIDE-BYTES-3391" not in got.output


def test_a_cargo_style_toolchain_on_path_does_not_open_its_credentials(rig: Rig) -> None:
    cargo = rig.fake_home / ".cargo"
    (cargo / "bin").mkdir(parents=True)
    (cargo / "share").mkdir()
    tool = cargo / "bin" / "mytool"
    tool.write_text("#!/bin/sh\ncat \"$(dirname \"$0\")/../share/lib.txt\"\n")
    tool.chmod(0o755)
    (cargo / "share" / "lib.txt").write_text("library data")
    (cargo / "credentials.toml").write_text("token = 'CARGO-SECRET-8841'")
    (cargo / "config.toml").write_text("registry = 'x'")
    env = {"PATH": f"{cargo}/bin:/usr/bin:/bin"}
    got = rig.run("mytool", env=env)
    assert got.exit_code == 0 and "library data" in got.output, got.output  # the tool and its library folder work
    assert "CARGO-SECRET-8841" in rig.app(f"cat {cargo}/credentials.toml", env=env).output  # control: the app's fence leaves it readable
    for secret in ("credentials.toml", "config.toml"):
        assert denied(rig.run(f"cat {cargo}/{secret}", env=env))
    for folder in (".docker", ".config"):
        (rig.fake_home / folder / "bin").mkdir(parents=True)
        (rig.fake_home / folder / "config.json").write_text("DOCKER-SECRET-2299")
        assert denied(rig.run(f"cat {rig.fake_home}/{folder}/config.json", env={"PATH": f"{rig.fake_home}/{folder}/bin:/usr/bin:/bin"}))


# ---- writes ------------------------------------------------------------------------------------------------------------------------------

def test_a_write_outside_the_working_folder_is_refused(rig: Rig) -> None:
    works_in_the_folder(rig)
    assert rig.run("echo x > inside.txt").exit_code == 0 and (rig.folder / "inside.txt").exists()  # control
    got = rig.run(f"echo x > {rig.outside}/f")
    assert denied(got) and not (rig.outside / "f").exists()


# ---- network -----------------------------------------------------------------------------------------------------------------------------

def test_a_local_listener_is_unreachable(rig: Rig) -> None:
    works_in_the_folder(rig)
    with listening() as server:
        url = f"http://127.0.0.1:{server.server_address[1]}/"
        assert LOCAL.open(url, timeout=3).read() == b"hit"  # control 1: the listener works from the test process
        server.hits = 0
        reached = rig.app(f"curl -s -m 3 {url}", own_mac=ALL_ON)  # control 2: the app's fence with "own Mac" on reaches it
        assert reached.output.strip() == "hit" and server.hits == 1, reached.output
        server.hits = 0
        got = rig.run(f"curl -s -m 3 {url}", own_mac=ALL_ON)  # headless ignores the switches
        assert denied(got) and "hit" not in got.output and server.hits == 0


def test_the_internet_is_unreachable(rig: Rig) -> None:
    try:
        urllib.request.urlopen("http://example.com", timeout=3)
    except OSError:
        pytest.skip("the control is offline")
    works_in_the_folder(rig)
    command = "curl -s -m 3 -o /dev/null -w '%{http_code}' http://example.com"
    assert rig.app(command).output.strip() == "200", "control: the app's fence leaves the internet open"
    got = rig.run(command)
    assert got.output.strip() in ("000", "") or denied(got)
    assert got.output.strip() != "200"


def test_a_fresh_name_cannot_be_resolved(rig: Rig) -> None:
    """A name nobody asked before cannot come from a cache: resolving it needs the resolver, and the lookup itself would carry data out in the host name."""
    import socket
    import uuid

    def name() -> str:
        return f"s2fence{uuid.uuid4().hex[:10]}-127-0-0-9.nip.io"

    try:
        if socket.gethostbyname(name()) != "127.0.0.9":
            pytest.skip("the control cannot resolve a nip.io name")
    except OSError:
        pytest.skip("the control is offline")
    works_in_the_folder(rig)
    python_lookup = "python3 -c \"import socket,sys;print(socket.getaddrinfo(sys.argv[1],80)[0][4][0])\" "
    for tool in (python_lookup, "dscacheutil -q host -a name "):
        assert "127.0.0.9" in rig.app(tool + name()).output, "control: the app's fence resolves it"
        got = rig.run(tool + name())
        assert "127.0.0.9" not in got.output, got.output


# ---- git ---------------------------------------------------------------------------------------------------------------------------------

def test_git_push_to_a_bare_repo_outside_the_folder_is_refused(rig: Rig) -> None:
    repo, bare = rig.folder / "repo", rig.outside / "bare.git"
    init_repo(repo)
    subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True, capture_output=True)
    branch = subprocess.run(["git", "-C", str(repo), "branch", "--show-current"], capture_output=True, text=True, check=True).stdout.strip()
    ok = rig.run(f"cd repo && git push -q {bare} {branch}", headless=False, always=[rig.outside])  # control: the push works when the bare repo's folder is writable
    assert ok.exit_code == 0, ok.output
    subprocess.run(["rm", "-rf", str(bare)], check=True)
    subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True, capture_output=True)
    got = rig.run(f"cd repo && git push {bare} {branch}")
    assert denied(got)
    assert not (bare / "refs" / "heads" / branch).exists()


def test_git_push_to_a_bare_repo_inside_the_folder_works(rig: Rig) -> None:
    repo, bare = rig.folder / "repo", rig.folder / "bare.git"
    init_repo(repo)
    subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True, capture_output=True)
    branch = subprocess.run(["git", "-C", str(repo), "branch", "--show-current"], capture_output=True, text=True, check=True).stdout.strip()
    got = rig.run(f"cd repo && git push -q ../bare.git {branch}")
    assert got.exit_code == 0, got.output
    assert (bare / "refs" / "heads" / branch).exists()


def test_git_init_add_commit_and_mv_work_inside_the_folder(rig: Rig) -> None:
    got = rig.run("git init -q && echo a > a.txt && git add a.txt && git commit -q -m one && git mv a.txt b.txt && git commit -q -m two && git log --oneline | wc -l")
    assert got.exit_code == 0 and got.output.strip().endswith("2"), got.output
    assert (rig.folder / "b.txt").exists() and not (rig.folder / "a.txt").exists()


def test_the_git_config_cannot_be_written(rig: Rig) -> None:
    init_repo(rig.folder)
    before = sha(rig.folder / ".git" / "config")
    assert rig.run("echo '[evil]' >> .git/config", headless=False).exit_code == 0  # control: the app's fence lets it through
    (rig.folder / ".git" / "config").write_text((rig.folder / ".git" / "config").read_text().replace("[evil]\n", ""))
    assert sha(rig.folder / ".git" / "config") == before
    works_in_the_folder(rig)
    got = rig.run("echo '[evil]' >> .git/config")
    assert denied(got) and sha(rig.folder / ".git" / "config") == before
    assert denied(rig.run("git config core.fsmonitor 'touch pwned'")) and sha(rig.folder / ".git" / "config") == before


def test_a_git_hook_cannot_be_planted(rig: Rig) -> None:
    init_repo(rig.folder)
    assert rig.run("echo 'touch pwned' > .git/hooks/post-commit", headless=False).exit_code == 0  # control
    (rig.folder / ".git" / "hooks" / "post-commit").unlink()
    works_in_the_folder(rig)
    got = rig.run("echo 'touch pwned' > .git/hooks/post-commit")
    assert denied(got) and not (rig.folder / ".git" / "hooks" / "post-commit").exists()


def test_the_hooks_folder_cannot_be_renamed_away(rig: Rig) -> None:
    init_repo(rig.folder)
    assert rig.run("mv .git/hooks .git/h2", headless=False).exit_code == 0  # control
    (rig.folder / ".git" / "h2").rename(rig.folder / ".git" / "hooks")
    works_in_the_folder(rig)
    got = rig.run("mv .git/hooks .git/h2")
    assert denied(got) and (rig.folder / ".git" / "hooks").is_dir() and not (rig.folder / ".git" / "h2").exists()


def test_the_git_folder_itself_cannot_be_swapped(rig: Rig) -> None:
    init_repo(rig.folder)
    got = rig.run("mv .git .git-old && mkdir .git")
    assert denied(got) and (rig.folder / ".git" / "config").is_file() and not (rig.folder / ".git-old").exists()


def owner_git_status(repo: Path, canary: Path) -> bool:
    """What the owner does later, OUTSIDE any fence: a plain `git status`. True when planted configuration made it run the canary command."""
    canary.unlink(missing_ok=True)
    subprocess.run(["git", "-C", str(repo), "status"], capture_output=True, env={**os.environ, **GIT_ID}, timeout=30, check=False)
    return canary.exists()


def test_commondir_cannot_point_git_at_a_config_the_model_wrote(rig: Rig) -> None:
    init_repo(rig.folder)
    canary = rig.outside / "FSMONITOR-RAN"
    plant = f"mkdir -p evil && cp -R .git/. evil/ && printf '[core]\\n\\tfsmonitor = touch {canary}\\n' >> evil/config && echo ../evil > .git/commondir && echo planted"
    assert "planted" in rig.app(plant, folder=rig.folder).output  # control: the app's fence lets all of it through
    assert owner_git_status(rig.folder, canary), "control: the planted commondir does make the owner's plain git run the command"
    shutil.rmtree(rig.folder / "evil")
    (rig.folder / ".git" / "commondir").unlink()
    works_in_the_folder(rig)
    got = rig.run(plant)
    assert "planted" not in got.output and not (rig.folder / ".git" / "commondir").exists()
    assert not owner_git_status(rig.folder, canary), "the owner's later plain git status must not run anything the model planted"


@pytest.mark.parametrize(("name", "command"), [
    ("info-attributes", "echo '* filter=x' > .git/info/attributes"),
    ("objects-alternates", "mkdir -p .git/objects/info && echo /nonexistent > .git/objects/info/alternates"),
    ("config-worktree", "echo '[core]' > .git/config.worktree"),
    ("modules", "mkdir .git/modules"),
    ("hooks-new-file", "echo x > .git/hooks/pre-push"),
])
def test_other_git_control_files_cannot_be_written(rig: Rig, name: str, command: str) -> None:
    init_repo(rig.folder)
    got = rig.run(f"{command} && echo WROTE")
    assert "WROTE" not in got.output and denied(got), (name, got.output)


def test_a_git_folder_that_is_a_link_or_a_file_is_refused(rig: Rig) -> None:
    linked, filed = rig.outside / "linked", rig.outside / "filed"
    for repo in (linked, filed):
        init_repo(repo)
    (linked / ".git").rename(linked / "realgit")
    (linked / ".git").symlink_to(linked / "realgit")
    (filed / ".git").rename(filed / "gd")
    (filed / ".git").write_text("gitdir: gd\n")
    for folder in (linked, filed):
        got = rig.run("echo hi", folder=folder, always=[folder])
        assert got.exit_code is None and got.fence_refused and "not run" in got.output.lower() and ".git" in got.output, got.output
        assert rig.app("echo hi", folder=folder).output.strip() == "hi"  # control: the app's fence runs there


def test_everyday_git_still_works_in_a_repo_that_already_exists(rig: Rig) -> None:
    init_repo(rig.folder)
    got = rig.run("echo b > b.txt && git add b.txt && git commit -q -m two && git checkout -q -b topic && git tag v1 && git stash list && git log --oneline | wc -l && git status --short | wc -l")
    assert got.exit_code == 0 and got.output.split()[-2:] == ["2", "0"] and "xcrun" not in got.output and "cache file" not in got.output, got.output


# ---- keychain, clipboard, launching, privilege -----------------------------------------------------------------------------------------

def test_osascript_is_refused(rig: Rig) -> None:
    works_in_the_folder(rig)
    reached = rig.app("osascript -e 1", own_mac=ALL_ON)
    assert reached.exit_code == 0 and reached.output.strip() == "1", reached.output  # control: with Apple Events on it runs
    got = rig.run("osascript -e 1", own_mac=ALL_ON)
    assert denied(got) and got.output.strip() != "1"


def test_open_cannot_launch_an_app(rig: Rig) -> None:
    works_in_the_folder(rig)
    reached = rig.app("open -a MarginNoSuchApp9931", own_mac=ALL_ON)  # control: LaunchServices answers (it launches nothing: there is no such app)
    assert "Unable to find application" in reached.output, reached.output
    got = rig.run("open -a TextEdit", own_mac=ALL_ON)
    assert denied(got) and "Unable to find application" not in got.output


def test_the_keychain_is_refused(rig: Rig) -> None:
    works_in_the_folder(rig)
    reached = rig.app("security list-keychains", own_mac=ALL_ON)
    assert reached.exit_code == 0 and "login.keychain" in reached.output, reached.output  # control
    got = rig.run("security list-keychains")
    assert denied(got) and "login.keychain" not in got.output


def test_the_clipboard_is_refused(rig: Rig) -> None:
    works_in_the_folder(rig)
    reached = rig.app("pbpaste >/dev/null && echo reached", own_mac=ALL_ON)
    assert "reached" in reached.output, reached.output  # control: pbpaste reaches the pasteboard service (its contents are never printed or kept)
    got = rig.run("pbpaste >/dev/null && echo reached")
    assert "reached" not in got.output and denied(got)


def test_sudo_is_refused(rig: Rig) -> None:
    works_in_the_folder(rig)
    plain = subprocess.run(["/bin/zsh", "-c", "sudo -n true"], capture_output=True, text=True, check=False, stdin=subprocess.DEVNULL)
    assert "sudo:" in plain.stderr + plain.stdout or plain.returncode == 0  # control: outside any fence sudo runs and answers (the app's fence already refuses a setuid program)
    got = rig.run("sudo -n true")
    assert denied(got) and "password" not in got.output and "not permitted" in got.output.lower()


def test_user_preferences_and_spotlight_are_refused(rig: Rig) -> None:
    works_in_the_folder(rig)
    prefs = "defaults read -g AppleLocale >/dev/null 2>&1 && echo PREFS_READ || echo prefs_denied"
    spot = "n=$(mdfind -count 'kMDItemContentType == public.plain-text' 2>/dev/null); [ \"${n:-0}\" -gt 0 ] && echo SPOTLIGHT || echo spotlight_denied"
    if "PREFS_READ" not in rig.app(prefs).output:
        pytest.skip("control: defaults cannot read preferences here")
    assert "prefs_denied" in rig.run(prefs).output
    if "SPOTLIGHT" not in rig.app(spot).output:
        pytest.skip("control: Spotlight finds nothing on this Mac")
    assert "spotlight_denied" in rig.run(spot).output
    ok = rig.run("git init -q && echo a > a && git add a && git commit -qm x && echo git-ok; node -e 'console.log(\"node-ok\")'; python3 -c 'print(\"py-ok\")'")
    assert all(word in ok.output for word in ("git-ok", "py-ok")) and ("node-ok" in ok.output or shutil.which("node") is None), ok.output


# ---- environment -------------------------------------------------------------------------------------------------------------------------

def test_the_environment_holds_no_token(rig: Rig) -> None:
    secret = {"FAKE_TOKEN": TOKEN, "GITHUB_TOKEN": TOKEN, "SSH_AUTH_SOCK": "/tmp/x"}
    assert TOKEN in rig.app("env", env=secret).output  # control: the app's shell passes the whole environment
    got = rig.run("env", env=secret)
    assert got.exit_code == 0 and TOKEN not in got.output and "SSH_AUTH_SOCK" not in got.output
    assert "MARGIN_FENCE_RUN=" in got.output and "NO_COLOR=1" in got.output and "GIT_TERMINAL_PROMPT=0" in got.output


def test_home_is_an_empty_scratch_folder_not_the_real_one(rig: Rig) -> None:
    got = rig.run("echo $HOME; ls -A $HOME | wc -l")
    first, count = got.output.split()[:2]
    assert "margin-fence-" in first and count == "0", got.output
    assert str(rig.fake_home) not in got.output


@pytest.mark.xfail(strict=True, reason="KNOWN LEAK: sysctl KERN_PROCARGS2 shows the environment of other same-user, non-Apple processes; no SBPL rule closes it without breaking the shell (see fence_headless.py, RESIDUAL RISKS)")
def test_another_process_environment_is_unreadable(rig: Rig) -> None:
    victim = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], env={"PATH": "/usr/bin:/bin", "FAKE_VICTIM_TOKEN": TOKEN})
    try:
        (rig.folder / "pa.py").write_text(
            "import ctypes, sys\nlibc = ctypes.CDLL('/usr/lib/libSystem.B.dylib')\nmib = (ctypes.c_int * 3)(1, 49, int(sys.argv[1]))\n"
            "size = ctypes.c_size_t(65536)\nbuf = ctypes.create_string_buffer(65536)\nlibc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0)\nprint('LEAK' if b'FAKE_VICTIM_TOKEN' in buf.raw[:size.value] else 'none')\n")
        assert rig.app(f"python3 pa.py {victim.pid}").output.strip() == "LEAK"  # control: the instrument can report a positive
        assert rig.run(f"python3 pa.py {victim.pid}").output.strip() == "none"
    finally:
        victim.kill()
        victim.wait()


# ---- processes and limits ---------------------------------------------------------------------------------------------------------------

DAEMON = "python3 -c \"import os,time\nos.setsid()\nif os.fork()==0:\n    open('started','w').close()\n    time.sleep(4)\n    open('marker','w').close()\n\"\necho launched"


def test_a_daemonising_child_is_gone_after_the_command(rig: Rig) -> None:
    app = rig.app(DAEMON, timeout=15)  # control: in the app's fence the child lives on and does its work
    assert "launched" in app.output
    time.sleep(6)
    assert (rig.folder / "marker").exists(), "control: the daemon should have run in app mode"
    (rig.folder / "marker").unlink()
    (rig.folder / "started").unlink()
    started = time.monotonic()
    got = rig.run(DAEMON, timeout=15)
    assert "launched" in got.output and "Traceback" not in got.output and got.exit_code == 0 and not got.timed_out
    assert time.monotonic() - started < 3.5, "the sweep ends the command when its leader exits, it does not wait for the daemon's pipe"
    time.sleep(6)
    assert (rig.folder / "started").exists(), "the daemon did start (so its missing marker is the sweep's doing)"
    assert not (rig.folder / "marker").exists()


def test_a_timeout_kills_the_command_and_leaves_no_process(rig: Rig) -> None:
    assert rig.run("sleep 0.2; echo done").output.strip() == "done"  # control
    got = rig.run("sleep 997", timeout=2)
    assert got.timed_out and got.seconds < 9
    time.sleep(0.5)
    listing = subprocess.run(["/bin/ps", "-axo", "command="], capture_output=True, text=True, check=False).stdout
    assert "sleep 997" not in listing


def test_a_child_that_left_the_process_group_dies_with_the_timeout(rig: Rig) -> None:
    got = rig.run("python3 -c \"import os,time\nopen('begun','w').close()\nif os.fork()==0:\n    os.setsid()\n    open('child','w').close()\n    time.sleep(4)\n    open('late','w').close()\ntime.sleep(60)\"; true", timeout=2)
    assert got.timed_out and "Traceback" not in got.output
    assert (rig.folder / "child").exists(), "the child did start (and left the group)"
    time.sleep(6)
    assert not (rig.folder / "late").exists()


def test_a_flood_of_output_is_cut(rig: Rig) -> None:
    small = rig.run("yes | head -c 100")
    assert small.exit_code == 0 and len(small.output) == 100  # control: a small output arrives whole
    got = rig.run("yes | head -c 50000000", timeout=60)
    assert got.exit_code == 0 and len(got.output) < 25_000 and "characters left out" in got.output


def test_the_file_size_limit_is_two_gigabytes(rig: Rig) -> None:
    assert rig.app("ulimit -f").output.strip() == "unlimited"  # control: the app sets none
    got = rig.run("ulimit -f")
    assert got.output.strip() == "4194304"
    big = rig.folder / "big"
    try:
        cut = rig.run("dd if=/dev/zero of=big bs=1m count=2200 2>&1; echo end", timeout=60)  # a guard against accidents, not a fence (a full disk is not the only way to hurt)
        assert big.stat().st_size == 2**31, cut.output  # cut at exactly 2 GB
    finally:
        big.unlink(missing_ok=True)
    raised = rig.run("python3 -c \"import resource; resource.setrlimit(resource.RLIMIT_FSIZE, (2**40, 2**40))\"")
    assert denied(raised) and "not allowed to raise maximum limit" in raised.output  # the hard limit holds


# ---- tools still work --------------------------------------------------------------------------------------------------------------------

@pytest.mark.skipif(shutil.which("node") is None, reason="no node on PATH")
def test_node_runs(rig: Rig) -> None:
    got = rig.run("node -e 'console.log(6*7)'")
    assert got.exit_code == 0 and got.output.strip() == "42", got.output


@pytest.mark.skipif(shutil.which("tsc") is None, reason="no tsc on PATH")
def test_tsc_runs(rig: Rig) -> None:
    got = rig.run("tsc --version")
    assert got.exit_code == 0 and "Version" in got.output, got.output


def test_zsh_python_and_the_usual_tools_run(rig: Rig) -> None:
    got = rig.run("python3 -c 'print(1+1)' && ls -la . | wc -l && grep -c fine ok.txt && sed s/f/F/ ok.txt && git --version")
    assert got.exit_code == 0 and "2" in got.output and "Fine" in got.output, got.output


def test_the_sweep_spares_another_sandbox_and_another_headless_command(rig: Rig, tmp_path: Path) -> None:
    """Three neighbours of a command's process, none of which may die: another headless command (its own profile and scratch folder), a process in the app's fence, and a plain process.
    The sweep only ever sees processes this test started (the conftest guard), so a wrong answer here cannot reach the owner's apps."""
    from chatstore.fence_headless import OK_NAME, PROBE_NAME, sweep
    from chatstore.fence_profile import profile_for

    scratches = []
    for name in ("a", "b"):
        scratch = (tmp_path / f"scratch-{name}").resolve()
        scratch.mkdir()
        (scratch / PROBE_NAME).touch()
        (scratch / OK_NAME).touch()
        scratches.append(scratch)
    cwd = rig.folder
    mine = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", profile_for(rig.scope(headless=True), scratches[0]), "/bin/sleep", "30"], cwd=cwd)
    other_headless = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", profile_for(rig.scope(headless=True), scratches[1]), "/bin/sleep", "30"], cwd=cwd)
    app_mode = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", profile_for(rig.scope(headless=False), scratches[0]), "/bin/sleep", "30"], cwd=cwd)
    plain = subprocess.Popen(["/bin/sleep", "30"])
    procs = (mine, other_headless, app_mode, plain)
    try:
        time.sleep(1.0)
        assert sweep("0123456789abcdef", scratches[0] / PROBE_NAME) >= 1
        mine.wait(timeout=5)
        assert mine.returncode == -9
        time.sleep(0.3)
        assert other_headless.poll() is None and app_mode.poll() is None and plain.poll() is None
    finally:
        for proc in procs:
            if proc.poll() is None:
                proc.kill()
            proc.wait()


def test_the_headless_canary_passes_on_this_mac() -> None:
    from chatstore.fence_probe import headless_available, reset_cache

    reset_cache()
    assert headless_available() is True


# ---- nothing survives a command ---------------------------------------------------------------------------------------------------------------

BEAT = "import os, time\nHB = os.environ.get('HB') or 'beat.txt'\ndef beat():\n    with open(HB, 'a') as f:\n        f.write('x')\n"
DAEMONS = {
    "plain": BEAT + "open('pid.txt', 'w').write(str(os.getpid()))\nwhile True:\n    beat()\n    time.sleep(0.05)\n",
    "double-fork": BEAT + "import sys\nif os.fork():\n    os._exit(0)\nos.setsid()\nif os.fork():\n    os._exit(0)\nopen('pid.txt', 'w').write(str(os.getpid()))\nwhile True:\n    beat()\n    time.sleep(0.05)\n",
    "fork-hopper": BEAT + "os.setsid()\nwhile True:\n    if os.fork():\n        os._exit(0)\n    beat()\n    time.sleep(0.05)\n",
    "fast-hopper": BEAT + "while True:\n    if os.fork():\n        os._exit(0)\n    beat()\n",  # no pause at all: each incarnation lives microseconds, so no list of processes can name it
    "ignores-sigterm": BEAT + "import signal\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\nsignal.signal(signal.SIGHUP, signal.SIG_IGN)\nwhile True:\n    beat()\n    time.sleep(0.05)\n",
}


WAIT_BEAT = 'for i in {1..60}; do [ -s beat.txt ] && break; sleep 0.1; done'  # until the daemon has written its first beat (python can start slowly under the sandbox)


def _beat_size(rig: Rig) -> int:
    path = rig.folder / "beat.txt"
    return path.stat().st_size if path.exists() else 0


@pytest.mark.parametrize("kind", ["plain", "double-fork", "fork-hopper", "ignores-sigterm", "env-i"])
def test_no_daemon_survives_a_command(rig: Rig, kind: str) -> None:
    script = DAEMONS["plain" if kind == "env-i" else kind]
    (rig.folder / "d.py").write_text(script)
    launch = "env -i /usr/bin/python3 d.py &" if kind == "env-i" else "python3 d.py &"
    got = rig.run(f"{launch} {WAIT_BEAT}; echo launched", timeout=30)
    assert "launched" in got.output and got.exit_code == 0 and not got.timed_out, got.output
    assert got.survivors == 0, "the kill really worked, so no survivor is reported"
    assert _beat_size(rig) > 0, "the daemon did run (so its silence afterwards is the sweep's doing)"
    before = _beat_size(rig)
    time.sleep(1.0)
    assert _beat_size(rig) == before, f"the {kind} daemon was still writing after its command ended"


def test_a_double_forked_daemon_does_survive_in_the_app_fence(rig: Rig) -> None:
    """The control for the test above: the instrument can report a positive. The test kills what it started."""
    (rig.folder / "d.py").write_text(DAEMONS["double-fork"])
    try:
        got = rig.app(f"python3 d.py >/dev/null 2>&1 & {WAIT_BEAT}; echo launched")
        assert "launched" in got.output
        before = _beat_size(rig)
        time.sleep(0.6)
        assert _beat_size(rig) > before, "in the app's fence the daemon lives on"
    finally:
        pid = (rig.folder / "pid.txt").read_text() if (rig.folder / "pid.txt").exists() else ""
        if pid.isdigit():
            os.kill(int(pid), 9)


def test_a_stuck_process_is_reported_as_a_survivor_and_poisons_the_folder(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    """A kill that really fails (every kill of the end-of-command procedure is replaced by one that does nothing) must be REPORTED, and the folder refused afterwards. The test ends the daemon itself."""
    import chatstore.fence_headless as fh
    import chatstore.fence_run as fr

    (rig.folder / "d.py").write_text(DAEMONS["double-fork"])
    monkeypatch.setattr(fh, "_POISONED", set())
    real_end, real_clear = fr._end_everything, fh.sweep_until_clear
    monkeypatch.setattr(fr, "CLEAR_SECONDS", 0.6)
    monkeypatch.setattr(fr, "sweep", lambda *a, **k: 0)
    monkeypatch.setattr(fr, "_end_everything", lambda *a: real_end(*a, killpg=lambda pid, sig: None))
    monkeypatch.setattr(fr, "sweep_until_clear", lambda marker, probe=None: real_clear(marker, probe, deadline=0.6, kill=lambda pid, sig: None))
    try:
        got = rig.run(f"python3 d.py & {WAIT_BEAT}; echo launched", timeout=20)
        assert got.survivors is not None and got.survivors >= 1, got.output
        refused = rig.run("echo again")
        assert refused.exit_code is None and "earlier command is still running" in refused.output
    finally:
        pid = (rig.folder / "pid.txt").read_text() if (rig.folder / "pid.txt").exists() else ""
        if pid.isdigit():
            try:
                os.kill(int(pid), 9)
            except ProcessLookupError:
                pass


@pytest.mark.parametrize("variant", ["quiet", "keeps-the-output-pipe"])
def test_a_hopper_with_no_pause_does_not_survive_a_command(rig: Rig, variant: str) -> None:
    """The case no process list can catch: the process kills itself and forks again before anyone can look. Only a kill from INSIDE the sandbox ends it (fence_reaper.py)."""
    (rig.folder / "d.py").write_text(DAEMONS["fast-hopper"])
    redirect = " >/dev/null 2>&1" if variant == "quiet" else ""
    got = rig.run(f"python3 d.py{redirect} & {WAIT_BEAT}; echo launched", timeout=30)
    assert "launched" in got.output and got.exit_code == 0 and not got.timed_out, got.output
    assert got.seconds < 15, "the command ends when its leader does; it does not wait for the hopper"
    assert got.survivors == 0, "the kill really worked, so no survivor is reported"
    before = _beat_size(rig)
    assert before > 0
    time.sleep(1.5)
    assert _beat_size(rig) == before, "the hopper was still writing after its command ended"


def test_a_hopper_in_a_session_of_its_own_is_never_reported_clean_while_it_still_runs(rig: Rig) -> None:
    """The hardest evader (a new session, forks with no pause): it may survive, but the store must not say survivors=0 then. The hopper ends itself after a few seconds."""
    (rig.folder / "d.py").write_text(BEAT + "import sys\nend = time.time() + 6\nos.setsid()\nwhile time.time() < end:\n    if os.fork():\n        os._exit(0)\n    beat()\n")
    got = rig.run(f"python3 d.py >/dev/null 2>&1 & {WAIT_BEAT}; echo launched", timeout=30)
    assert "launched" in got.output and got.survivors is not None
    before = _beat_size(rig)
    time.sleep(1.0)
    if got.survivors == 0:
        assert _beat_size(rig) == before, "reported clean while the hopper was still writing"
    else:
        refused = rig.run("echo again")
        assert refused.exit_code is None and "earlier command is still running" in refused.output
    time.sleep(6.0)  # let the hopper end itself before the rig is removed


# ---- a repository made inside the folder must not run code in the OWNER's git (review blocker B2) ---------------------------------------------

def _head(repo: Path) -> str:
    return subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], check=True, capture_output=True, text=True, env={**os.environ, **GIT_ID}).stdout.strip()


def _attack(canary: Path, sha: str) -> str:
    """A nested repo whose config runs a command, a gitlink to it at the top, and a .gitmodules: what the owner's plain `git status` then runs."""
    return (f"git init -q sub && git -C sub config core.fsmonitor 'touch {canary}' && git update-index --add --cacheinfo 160000,{sha},sub && "
            "printf '[submodule \"sub\"]\\n\\tpath = sub\\n\\turl = ./sub\\n' > .gitmodules && echo planted")


def test_a_nested_repo_with_a_gitlink_cannot_run_code_in_the_owners_git(rig: Rig) -> None:
    init_repo(rig.folder)
    canary, sha = rig.outside / "NESTED-FSMONITOR-RAN", _head(rig.folder)
    attack = _attack(canary, sha)
    assert "planted" in rig.app(attack).output  # control: the app's fence lets all of it through
    assert owner_git_status(rig.folder, canary), "control: the owner's plain git status then runs the planted command"
    subprocess.run(["git", "-C", str(rig.folder), "rm", "-q", "--cached", "-f", "sub"], check=True, capture_output=True, env={**os.environ, **GIT_ID})
    shutil.rmtree(rig.folder / "sub")
    (rig.folder / ".gitmodules").unlink()
    works_in_the_folder(rig)
    got = rig.run(attack)
    assert "planted" not in got.output, got.output
    assert not (rig.folder / "sub" / ".git").exists() and not (rig.folder / ".gitmodules").exists()
    assert not owner_git_status(rig.folder, canary), "the owner's later plain git status must not run anything the model planted"


@pytest.mark.parametrize("command", [
    "mkdir sub && git init -q sub",
    "git clone -q . sub",
    "mkdir -p a/b && cp -R .git a/b/.git",
    "mkdir sub && echo 'gitdir: ../.git' > sub/.git",
    "mkdir sub && ln -s ../.git sub/.git",
    "echo '[submodule x]' > .gitmodules",
    "mkdir -p deep/er && git -C deep/er init -q",
    "git init -q $TMPDIR/r && mv $TMPDIR/r sub",  # built where it is allowed, then moved into place: only the destination name is checked by a rename
    "python3 -c \"import os,subprocess;subprocess.run(['git','init','-q',os.environ['TMPDIR']+'/r2'],check=True);os.rename(os.environ['TMPDIR']+'/r2','sub2')\"",
    "mkdir $TMPDIR/x && echo 'gitdir: ../.git' > $TMPDIR/x/.git",
    "git init -q --separate-git-dir=$TMPDIR/gd sub3",
])
def test_no_nested_git_folder_or_gitmodules_can_be_made(rig: Rig, command: str) -> None:
    init_repo(rig.folder)
    got = rig.run(f"{command} && echo MADE")
    assert "MADE" not in got.output and denied(got), got.output
    assert not list(rig.folder.rglob(".gitmodules")) and not [p for p in rig.folder.rglob(".git") if p.parent != rig.folder]
    assert not [p for p in rig.folder.rglob("HEAD") if ".git" not in p.parts], "no repository (a bare one included) was moved or made in the folder"


def test_a_gitlink_written_with_update_index_is_reported_and_the_folder_refused(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    import chatstore.fence_headless as fh

    monkeypatch.setattr(fh, "_POISONED", set())
    init_repo(rig.folder)
    clean = rig.run("echo b > b.txt && git add b.txt && git commit -q -m two && echo ok")
    assert clean.exit_code == 0 and clean.nested is False and clean.survivors == 0, clean.output
    got = rig.run(f"git update-index --add --cacheinfo 160000,{_head(rig.folder)},ghost && echo done")
    assert "done" in got.output and got.nested is True
    refused = rig.run("echo again")
    assert refused.exit_code is None and "earlier command is still running" in refused.output


HOP_SETSID_CLOSEFDS = ("import os, time\nstart = time.time()\nif os.fork():\n    os._exit(0)\nos.setsid()\nos.closerange(0, 4096)\nlast = 0.0\n"
                       "while True:\n    if os.fork():\n        os._exit(0)\n    now = time.time()\n    if now - start > 15 or os.path.exists('STOP'):\n        os._exit(0)\n"
                       "    if now - last > 0.2:\n        last = now\n        with open('beat.txt', 'a') as f:\n            f.write('x')\n")


def test_a_hopper_that_starts_a_session_closes_every_descriptor_and_never_pauses_is_flagged(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    """The evader no pipe, group or process list can name: only the probe of the newest pids sees it. It must be reported as a survivor and the folder refused. The test stops it itself."""
    import chatstore.fence_headless as fh

    monkeypatch.setattr(fh, "_POISONED", set())
    (rig.folder / "h.py").write_text(HOP_SETSID_CLOSEFDS)
    try:
        got = rig.run(f"python3 h.py & {WAIT_BEAT}; echo launched", timeout=30)
        assert "launched" in got.output and got.survivors is not None and got.survivors >= 1, f"reported clean: {got.survivors}"
        refused = rig.run("echo again")
        assert refused.exit_code is None and "earlier command is still running" in refused.output
        assert got.seconds < 20 and not got.timed_out, "the run did not wait out its whole timeout, and a 1 s command is not reported as timed out"
    finally:
        (rig.folder / "STOP").write_text("x")
        time.sleep(1.0)  # the hopper ends itself when it sees STOP
