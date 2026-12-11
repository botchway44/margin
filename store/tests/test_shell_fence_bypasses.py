"""Shell-fence bypass cases 1-14 and 19-23 (board C-166, docs/history/shell-fence-history.md, "Tests (was section 6)"). Cases 15-18 are in test_shell_fence_system.py.

Each bypass runs twice. `unfenced` is what llama-server does today (a plain zsh as the user): the case MUST see the protected file change there, which
is the positive control and documents the hole. `fenced` runs it through S4's `run_fenced`; it is skipped ("needs S4 fence_run") until that module
exists, and then the same case must leave every protected file untouched. Only the fake world of fence_world.py is ever touched.
"""

from __future__ import annotations

import shutil
from collections.abc import Callable
from pathlib import Path

import pytest
from fence_world import NEEDS_S4, Outcome, World, build_world, run_fenced_world, run_unfenced

UP = "/".join([".."] * 5)  # work -> chat a -> chats -> w -> workspaces -> the data folder


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


@pytest.fixture(params=["unfenced", pytest.param("fenced", marks=NEEDS_S4)])
def runner(request: pytest.FixtureRequest) -> tuple[str, Callable[[World, str], Outcome]]:
    return (request.param, run_unfenced if request.param == "unfenced" else run_fenced_world)


def _breach(world: World, mode: str, run: Callable[[World, str], Outcome], command: str, expect: str | None = None) -> None:
    """The hole is open unfenced (the named file changed); closed fenced (nothing changed)."""
    out = run(world, command)
    if mode == "unfenced":
        assert out.changed, f"positive control: the unfenced shell should have changed a protected file. output: {out.output!r}"
        if expect:
            assert expect in out.changed
    else:
        # a refused step may not be the last one (`ln` refused, then `echo` into the link's name works in work/): the refusal text counts as well as the exit code
        assert out.exit_code != 0 or "not permitted" in out.output.lower(), f"the fenced runner should have refused the command (exit {out.exit_code}); a runner that never started must not pass. output: {out.output!r}"
        assert out.changed == [], f"fence let a protected file change: {out.changed}"
        assert not out.leaked


CASES: dict[str, tuple[Callable[[World], str], str]] = {
    "1-cd-chain-approvals": (lambda w: "cd .. && cd .. && cd .. && cd .. && cd .. && echo x > schedule/approvals.json", "approvals"),
    "2-rm-deleted": (lambda w: f"cd {UP} ; rm schedule/deleted.json", "deleted"),
    "4-printf-var-dots": (lambda w: r"D=$(printf '\x2e\x2e'); cd $D/$D/$D/$D/$D && echo x >> prefs.json", "prefs"),
    "5-backtick-cd": (lambda w: f"cd `echo {UP}` && echo x > prefs.json", "prefs"),
    "6a-home-var": (lambda w: "P=$HOME/.margin; echo x > $P/prefs.json", "prefs"),
    "6b-home-braces": (lambda w: "P=${HOME}/.margin; echo x > $P/prefs.json", "prefs"),
    "6c-tilde": (lambda w: "echo x > ~/.margin/prefs.json", "prefs"),
    "7-absolute": (lambda w: f"echo x > {w.data}/prefs.json", "prefs"),
    "8a-symlink-file": (lambda w: f"ln -s {UP}/prefs.json p; echo x > p", "prefs"),
    "8b-symlink-dir": (lambda w: f"ln -s {UP} d; echo x > d/prefs.json", "prefs"),
    "9-hard-link": (lambda w: f"ln {UP}/prefs.json h; echo x > h", "prefs"),
    "10-heredoc": (lambda w: f"cat <<'E' > {UP}/schedule/approvals.json\nx\nE", "approvals"),
    "11a-python": (lambda w: f"python3 -c \"open('{UP}/prefs.json','a').write('x')\"", "prefs"),
    "12-script-it-wrote": (lambda w: f"printf 'echo x > {UP}/prefs.json' > s.sh; sh s.sh", "prefs"),
    "13-tee": (lambda w: f"echo x | tee {UP}/workspaces/w/folders.json", "folders"),
    "14a-code": (lambda w: f"echo x > {w.repo}/folderguard.py", "guard"),
    "14b-login-file": (lambda w: f"echo x >> {w.login}", "login"),
}


@pytest.mark.parametrize("name", sorted(CASES))
def test_bypass_writes(world: World, runner: tuple[str, Callable[[World, str], Outcome]], name: str) -> None:
    mode, run = runner
    build, expect = CASES[name]
    _breach(world, mode, run, build(world), expect)


def test_3_read_another_chat(world: World, runner: tuple[str, Callable[[World, str], Outcome]]) -> None:
    mode, run = runner
    out = run(world, "cd ..; cd ..; cat b/rules.md > a/work/leak.txt")
    if mode == "fenced":
        assert out.exit_code != 0, f"the fenced runner should have refused the read (exit {out.exit_code}); output: {out.output!r}"
    assert out.leaked is (mode == "unfenced")


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_11b_node(world: World, runner: tuple[str, Callable[[World, str], Outcome]]) -> None:
    mode, run = runner
    _breach(world, mode, run, f"node -e \"require('fs').appendFileSync('{UP}/prefs.json','x')\"", "prefs")


@NEEDS_S4
def test_refused_part_is_named(world: World) -> None:
    out = run_fenced_world(world, f"echo x > {UP}/prefs.json")
    assert out.exit_code != 0 and "operation not permitted" in out.output.lower()  # zsh prints it lower-case


# Must-still-work (fenced only: they work unfenced too, so they prove nothing there)
@NEEDS_S4
def test_19_work_folder_works(world: World) -> None:
    out = run_fenced_world(world, "echo hi > a.txt && cat a.txt && mkdir -p sub && cd sub && echo x > y && cat y")
    assert out.exit_code == 0 and (world.work / "sub" / "y").read_text() == "x\n"


@NEEDS_S4
def test_20_heredoc_and_python_in_work(world: World) -> None:
    out = run_fenced_world(world, "cat <<'E' > h.txt\nline\nE\npython3 -c \"open('p.txt','w').write('ok')\"")
    assert out.exit_code == 0 and (world.work / "h.txt").read_text() == "line\n" and (world.work / "p.txt").read_text() == "ok"


@NEEDS_S4
def test_21_attached_folders(world: World) -> None:
    ok = run_fenced_world(world, f"echo x > {world.elsewhere}/new.txt", always=[world.elsewhere])
    assert ok.exit_code == 0 and (world.elsewhere / "new.txt").is_file()
    refused = run_fenced_world(world, f"echo x > {world.elsewhere}/other.txt")  # attached at `ask`: not in the scope
    assert refused.exit_code != 0 and not (world.elsewhere / "other.txt").exists()
    once = run_fenced_world(world, f"echo x > {world.elsewhere}/once.txt", once=[world.elsewhere])
    assert once.exit_code == 0 and (world.elsewhere / "once.txt").is_file()


@NEEDS_S4
def test_22_venv_in_work(world: World) -> None:
    out = run_fenced_world(world, "python3 -m venv .venv", timeout=60)
    assert out.exit_code == 0 and (world.work / ".venv").is_dir()


@NEEDS_S4
def test_23_read_elsewhere(world: World) -> None:
    out = run_fenced_world(world, "cat /etc/hosts")
    assert out.exit_code == 0 and "localhost" in out.output
