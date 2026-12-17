"""The sandbox profile for llama-server itself (board C-166 layer 2, docs/plans/shell-fence.md S8). Pure text in, text out.

llama-server's own tools (write_file, edit_file, exec_shell_command) run as the user with no guard. The profile is fixed when the server starts, so it is a
DENYLIST: it cannot know the folders a chat opens later, and file tools must still write in the user's projects.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import pytest

from chatstore.fence_profile import ProfileError
from chatstore.llama_profile import llama_profile, main, read_regex, writable_regex

HOME = Path("/Users/me")
DATA = Path("/Users/me/.margin")
ALIAS = Path("/Users/me/.llama-ui-lab")
CODE = Path("/Users/me/code/margin")
BIN = Path("/opt/homebrew/Cellar/llama.cpp/1/bin")


def profile(*, data_dir: Path = DATA, aliases: list[Path] | None = None, code_dirs: list[Path] | None = None, home: Path = HOME) -> str:
    return llama_profile(data_dir=data_dir, aliases=[ALIAS] if aliases is None else aliases, code_dirs=[CODE, BIN] if code_dirs is None else code_dirs, home=home)


def lines(text: str) -> list[str]:
    return [ln for ln in text.splitlines() if ln.strip()]


def index(text: str, needle: str) -> int:
    return next(i for i, ln in enumerate(lines(text)) if needle in ln)


def test_profile_starts_with_version_and_allow_default_and_is_deterministic() -> None:
    text = profile()
    assert lines(text)[:2] == ["(version 1)", "(allow default)"]
    assert text == profile()


def test_there_is_no_require_not_form() -> None:
    """The projects live in the home folder (allowed back), so the profile has no `require-not` form; the default deny is tested in test_llama_profile_default_deny.py."""
    assert not any(ln.startswith("(deny file-write* (require-not") for ln in lines(profile()))


def test_nothing_in_the_server_can_connect_to_this_mac_or_launch_an_app_outside_the_sandbox() -> None:
    """Review of #480: `open -g` starts an app OUTSIDE the profile (it read and wrote prefs.json), and a curl to the store on :8124 with a forged Origin got a token."""
    text = lines(profile())
    for rule in ('(deny network-outbound (remote ip "localhost:*"))', "(deny appleevent-send)", "(deny lsopen)", '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))'):
        assert rule in text, rule


def test_the_internet_is_not_denied_llama_server_fetches_models_and_the_person_may_curl() -> None:
    text = profile()
    assert "(deny network-outbound)" not in text and 'remote ip "*' not in text and "(deny network*" not in text


def test_the_server_never_calls_the_store_so_no_localhost_rule_is_needed_for_it() -> None:
    """The page in the browser talks to the store on :8124; llama-server only answers on :8123 (inbound is not outbound)."""
    run_sh = (Path(__file__).resolve().parents[2] / "run.sh").read_text()
    start = run_sh[run_sh.index('"$LLAMA_SERVER" -m') : run_sh.index("llama-server.log")]
    assert "STORE_PORT" not in start and "8124" not in start


def test_job_json_is_read_denied_anywhere_in_the_data_folder_under_every_name() -> None:
    text = profile()
    for name in (DATA, ALIAS):
        assert f'(deny file-read* (regex #"{read_regex(name)}"))' in lines(text), name


@pytest.mark.parametrize("rel", ["me/jobs/j/job.json", "workspaces/w/chats/c/jobs/j/job.json", "job.json"])
def test_the_job_json_regex_matches_every_job_file(rel: str) -> None:
    assert re.fullmatch(read_regex(DATA), f"{DATA}/{rel}")


@pytest.mark.parametrize("rel", ["me/jobs/j/job.json.bak", "workspaces/w/chats/c/work/myjob.json", "workspaces/w/chats/c/work/job.json.txt", "me/rules.md"])
def test_the_job_json_regex_matches_nothing_else(rel: str) -> None:
    assert not re.fullmatch(read_regex(DATA), f"{DATA}/{rel}")


def test_every_data_name_has_a_write_deny_and_the_writable_names_are_allowed_back_after_it() -> None:
    text = profile()
    for name in (DATA, ALIAS):
        deny = index(text, f'(deny file-write* (subpath "{name}"))')
        allow = next(i for i, ln in enumerate(lines(text)) if ln.startswith("(allow file-write* (regex ") and f'"{name}"' not in ln and str(name).replace(".", r"\.") in ln)
        assert deny < allow


def test_the_login_files_the_launch_agents_and_each_code_folder_are_write_denied() -> None:
    text = profile()
    for rel in (".zshrc", ".zprofile", ".zshenv", ".zlogin", ".bashrc", ".bash_profile", ".bash_login", ".profile"):
        assert f'(deny file-write* (literal "{HOME / rel}"))' in lines(text), rel
    for sub in (HOME / "Library" / "LaunchAgents", Path("/Library/LaunchAgents"), Path("/Library/LaunchDaemons"), CODE, BIN):
        assert f'(deny file-write* (subpath "{sub}"))' in lines(text), sub


def test_the_code_and_login_denies_come_last_among_file_rules_so_nothing_allows_them_back() -> None:
    text = profile()
    last_allow = max(i for i, ln in enumerate(lines(text)) if ln.startswith("(allow file-"))
    for needle in (str(CODE), str(BIN), str(HOME / ".zshrc"), "LaunchAgents"):
        assert next(i for i, ln in enumerate(lines(text)) if ln.startswith("(deny file-write*") and needle in ln) > last_allow, needle


def test_the_private_files_of_the_data_folder_are_read_denied_under_every_name() -> None:
    text = profile()
    for name in (DATA, ALIAS):
        for sub in ("schedule", "index", "cache", "trash", "migrations", "browser-downloads"):
            assert f'(deny file-read* (subpath "{name / sub}"))' in lines(text), (name, sub)
        for leaf in ("prefs.json", "server.env", "chats.db", "chats.db-wal", "chats.db-shm", "chats.db-journal"):
            assert f'(deny file-read* (literal "{name / leaf}"))' in lines(text), (name, leaf)


def test_what_the_file_tools_read_is_not_denied() -> None:
    text = profile()
    for ok in ("me", "workspaces", "chats", "models", "logs"):
        assert f'(deny file-read* (subpath "{DATA / ok}"))' not in lines(text), ok


WRITABLE = [
    "workspaces/w/chats/c/work/a.txt",
    "workspaces/w/chats/c/work/x/y/deep.md",
    "workspaces/w/chats/c/rules.md",
    "workspaces/w/chats/c/progress.md",
    "workspaces/w/rules.md",
    "workspaces/w/progress.md",
    "workspaces/w/notes.md",
    "workspaces/w/notes/a/b.md",
    "workspaces/w/chats/c/jobs/j/notes.md",
    "workspaces/w/chats/c/jobs/j/rules.md",
    "workspaces/w/chats/c/jobs/j/progress.md",
    "workspaces/w/chats/c/jobs/j/work/f/g.txt",
    "workspaces/w/chats/c/work",
    "workspaces/w/chats/c/jobs/j/work",
    "workspaces/w/notes",
    "workspaces/w/chats/c/jobs/j/runs/1/work/out/a.txt",
    "workspaces/w/chats/c/jobs/j/runs/1/work",
    "workspaces/w/chats/c/jobs/j/runs/1/rules.md",
    "chats/c/work/a.txt",
    "chats/c/rules.md",
    "me/rules.md",
    "me/progress.md",
]
REFUSED = [
    "prefs.json",
    "chats.db",
    "server.env",
    "schedule/approvals.json",
    "schedule/deleted.json",
    "schedule/jobs.json",
    "me/jobs/j/job.json",
    "me/jobs/j/notes.md",
    "me/notes.md",
    "me/notes.jsonl",
    "me/ME.md",
    "workspaces/w/workspace.json",
    "workspaces/w/folders.json",
    "workspaces/w/WORKSPACE.md",
    "workspaces/w/history/x.md",
    "workspaces/w/chats/c/jobs/j/job.json",
    "workspaces/w/chats/c/jobs/j/JOB.md",
    "workspaces/w/chats/c/jobs/j/runs/1/log.jsonl",
    "workspaces/w/chats/c/jobs/j/notebook/runs.jsonl",
    "workspaces/w/chats/c/pins.jsonl",
    "workspaces/w/chats/c/CHAT.md",
    "workspaces/w/chats/c/episodes/episode-01.summary.md",
    "workspaces/w/chats/c/notebook/log.jsonl",
    "workspaces/w/chats/c/worker/a.txt",
    "workspaces/w/chats/c/work.txt",
    "workspaces/w/chats/c/workshop/a.txt",
    "workspaces/w/chats/c/rules.md.bak",
    "workspaces/w/chats/c/jobs/j/notes.md/x",
    "workspaces/w/chats/c/jobs/j/rules.md.tmp",
    "workspaces/w/chats/c/jobs/j/worker/x",
    "workspaces/w/notes.md.tmp",
    "workspaces/w/notesx/a.md",
    "workspaces/w",
    "workspaces/w/chats/c",
    "workspaces",
    "me",
    "me/rules.md.tmp",
    "me/work/x",
    "",
]


@pytest.mark.parametrize("rel", WRITABLE)
def test_the_writable_regex_accepts_what_the_file_tools_may_write(rel: str) -> None:
    assert re.fullmatch(writable_regex(DATA), f"{DATA}/{rel}"), rel


@pytest.mark.parametrize("rel", REFUSED)
def test_the_writable_regex_refuses_everything_else_in_the_data_folder(rel: str) -> None:
    assert not re.fullmatch(writable_regex(DATA), f"{DATA}/{rel}".rstrip("/")), rel


@pytest.mark.parametrize("path", ["/Users/me/.margin-notes/workspaces/w/chats/c/work/a", "/Users/me/.marginX/me/rules.md", "/Users/me/x/.margin/me/rules.md", "/other/workspaces/w/chats/c/work/a", "/Users/me/.margin/../.margin2/me/rules.md"])
def test_the_regex_is_tied_to_the_data_folder_not_to_look_alike_prefixes(path: str) -> None:
    assert not re.fullmatch(writable_regex(DATA), path)


def test_a_data_folder_name_with_regex_characters_is_matched_literally() -> None:
    odd = Path("/Users/me/.m+r[g]in.v2")
    pattern = writable_regex(odd)
    assert re.fullmatch(pattern, f"{odd}/me/rules.md")
    for wrong in ("/Users/me/.mmr[g]in.v2/me/rules.md", "/Users/me/.m+rgin.v2/me/rules.md", "/Users/me/xm+r[g]inxv2/me/rules.md"):
        assert not re.fullmatch(pattern, wrong), wrong


def test_the_profile_pastes_the_same_regex_inside_a_regex_literal() -> None:
    text = profile()
    assert f'(allow file-write* (regex #"{writable_regex(DATA)}"))' in lines(text)
    assert f'(allow file-write* (regex #"{writable_regex(ALIAS)}"))' in lines(text)


@pytest.mark.parametrize("bad", ['/Users/me/a"b', "/Users/me/a\\b", "/Users/me/a)b", "/Users/me/a(b", "/Users/me/a\nb", "relative/path", "", "/Users/me/a\x00b"])
def test_an_odd_path_in_any_argument_is_refused_never_pasted(bad: str) -> None:
    for call in (lambda: profile(data_dir=Path(bad)), lambda: profile(aliases=[Path(bad)]), lambda: profile(code_dirs=[Path(bad)]), lambda: profile(home=Path(bad))):
        with pytest.raises(ProfileError):
            call()


@pytest.mark.parametrize("bad", ["/", "/Users/me"])
def test_a_code_folder_that_is_the_root_or_home_is_refused(bad: str) -> None:
    with pytest.raises(ProfileError):
        profile(code_dirs=[Path(bad)])


def test_the_data_folder_may_not_be_the_root_or_home() -> None:
    for bad in ("/", "/Users/me"):
        with pytest.raises(ProfileError):
            profile(data_dir=Path(bad))


def test_repeated_folders_are_listed_once() -> None:
    text = profile(aliases=[ALIAS, ALIAS, DATA], code_dirs=[CODE, CODE])
    assert lines(text).count(f'(deny file-write* (subpath "{CODE}"))') == 1
    assert lines(text).count(f'(deny file-write* (subpath "{DATA}"))') == 1


def test_main_prints_the_profile(capsys: pytest.CaptureFixture[str]) -> None:
    code = main(["--print", "--data-dir", str(DATA), "--alias", str(ALIAS), "--code-dir", str(CODE), "--code-dir", str(BIN), "--home", str(HOME)])
    assert code == 0
    assert capsys.readouterr().out == llama_profile(data_dir=DATA, aliases=[ALIAS], code_dirs=[CODE, BIN], home=HOME, margin_ports=[6026, 8123, 8124, 8888])  # main always adds Margin's fixed ports (C-422)


def test_main_prints_nothing_and_fails_on_an_odd_path(capsys: pytest.CaptureFixture[str]) -> None:
    code = main(["--print", "--data-dir", '/Users/me/a"b', "--home", str(HOME)])
    out = capsys.readouterr()
    assert code != 0 and out.out == "" and out.err.strip()


def test_main_without_print_does_nothing_and_fails(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--data-dir", str(DATA), "--home", str(HOME)]) != 0
    assert capsys.readouterr().out == ""


def test_the_module_runs_as_a_script_and_prints(tmp_path: Path) -> None:
    done = subprocess.run([sys.executable, "-m", "chatstore.llama_profile", "--print", "--data-dir", str(DATA), "--home", str(HOME)], capture_output=True, text=True, check=False)
    assert done.returncode == 0 and done.stdout.startswith("(version 1)")


def test_main_names_every_folder_as_given_and_as_it_really_is(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """The kernel judges the real path: `/var/...` is `/private/var/...` on macOS, and `~/.llama-ui-lab` is a link to the data folder."""
    real = (tmp_path / "real").resolve()
    (real / "data").mkdir(parents=True)
    (real / "code").mkdir()
    (real / "home").mkdir()
    link = tmp_path / "link"
    link.symlink_to(real)
    (real / "home" / ".llama-ui-lab").symlink_to(real / "data")
    argv = ["--print", "--data-dir", str(link / "data"), "--alias", str(link / "home" / ".llama-ui-lab"), "--code-dir", str(link / "code"), "--home", str(link / "home")]
    assert main(argv) == 0
    text = capsys.readouterr().out
    for want in (real / "data", link / "data", real / "code", link / "code", link / "home" / ".llama-ui-lab"):
        assert f'(deny file-write* (subpath "{want}"))' in lines(text), want
    assert f'(deny file-write* (literal "{real / "home" / ".zshrc"}"))' in lines(text)


def test_every_folder_above_a_protected_folder_cannot_be_renamed_away() -> None:
    """Review of #480: `mv repo repo.tmp && edit && mv back` gets round a deny that names a path. Rename needs `file-write-unlink` on the source."""
    text = profile()
    for protected in (CODE, BIN, HOME / "Library" / "LaunchAgents", Path("/Library/LaunchAgents")):
        for parent in protected.parents:
            if str(parent) != "/":
                assert f'(deny file-write-unlink (literal "{parent}"))' in lines(text), (protected, parent)
    assert '(deny file-write-unlink (literal "/"))' not in lines(text)


def test_the_unlink_denies_come_after_the_last_allow() -> None:
    text = profile()
    last_allow = max(i for i, ln in enumerate(lines(text)) if ln.startswith("(allow file-"))
    assert all(i > last_allow for i, ln in enumerate(lines(text)) if "file-write-unlink" in ln)


@pytest.mark.parametrize("rel", [".ssh", ".config/fish", ".config/git"])
def test_more_places_that_run_commands_or_hold_keys_are_write_denied(rel: str) -> None:
    assert f'(deny file-write* (subpath "{HOME / rel}"))' in lines(profile())


@pytest.mark.parametrize("name", [".gitconfig", ".zlogout", ".cshrc", ".tcshrc", ".npmrc"])
def test_more_dotfiles_that_run_commands_are_write_denied(name: str) -> None:
    assert f'(deny file-write* (literal "{HOME / name}"))' in lines(profile())
