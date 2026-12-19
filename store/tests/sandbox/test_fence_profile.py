"""The sandbox profile text (board C-166, docs/plans/shell-fence.md S3). Pure text in, text out; the one live check compiles it with `sandbox-exec`."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from chatstore.fence_profile import ProfileError, profile_for, sbpl_quote
from chatstore.fence_scope import FenceScope

SANDBOX_EXEC = "/usr/bin/sandbox-exec"


def scope(
    *,
    writable: tuple[str, ...] = ("/proj/work",),
    private: tuple[str, ...] = ("/h/.margin/workspaces/w/chats/a",),
    names: tuple[str, ...] = ("/h/.margin", "/h/.llama-ui-lab"),
    extra: tuple[str, ...] = ("/code/margin",),
) -> FenceScope:
    return FenceScope(
        cwd=Path("/proj/work"),
        writable=tuple(Path(p) for p in writable),
        readable_private=tuple(Path(p) for p in private),
        data_names=tuple(Path(p) for p in names),
        deny_write_extra=tuple(Path(p) for p in extra),
    )


def lines(text: str) -> list[str]:
    return [ln for ln in text.splitlines() if ln.strip()]


def first(text: str, needle: str) -> int:
    return next(i for i, ln in enumerate(lines(text)) if needle in ln)


@pytest.mark.parametrize("bad", ['/a/b"c', "/a/b\\c", "/a/b)c", "/a/b(c", "/a/b\nc", "/a/b\x00c", "/a/b\rc", "/a/b\tc", "/a/b\x7fc"])
def test_quote_refuses_characters_that_could_end_the_string(bad: str) -> None:
    with pytest.raises(ProfileError):
        sbpl_quote(bad)


@pytest.mark.parametrize("bad", ["", "rel/path", "~/x", "./x"])
def test_quote_refuses_non_absolute(bad: str) -> None:
    with pytest.raises(ProfileError):
        sbpl_quote(bad)


def test_quote_keeps_ordinary_names_including_spaces_and_unicode() -> None:
    assert sbpl_quote("/Users/me/My Projects/café") == '"/Users/me/My Projects/café"'


def test_profile_error_is_a_value_error() -> None:
    assert issubclass(ProfileError, ValueError)


@pytest.mark.parametrize("field", ["writable", "private", "names", "extra"])
def test_a_bad_folder_name_in_any_scope_list_is_refused_never_pasted(field: str) -> None:
    kw: dict[str, tuple[str, ...]] = {field: ('/x/evil")(allow file-write* (subpath "/")',)}
    with pytest.raises(ProfileError):
        profile_for(scope(**kw), Path("/tmp/s"))
    with pytest.raises(ProfileError):
        profile_for(scope(**{field: ("/x/new\nline",)}), Path("/tmp/s"))


def test_a_bad_scratch_is_refused() -> None:
    with pytest.raises(ProfileError):
        profile_for(scope(), Path('/tmp/s"x'))
    with pytest.raises(ProfileError):
        profile_for(scope(), Path("rel"))


def test_profile_is_deterministic() -> None:
    assert profile_for(scope(), Path("/tmp/s")) == profile_for(scope(), Path("/tmp/s"))


def test_profile_starts_with_version_and_allow_default() -> None:
    assert lines(profile_for(scope(), Path("/tmp/s")))[:2] == ["(version 1)", "(allow default)"]


def test_every_data_name_gets_read_and_write_deny_before_any_allow_beyond_default() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    ls = lines(text)
    for name in ("/h/.margin", "/h/.llama-ui-lab"):
        q = f'(subpath "{name}")'
        read = [i for i, ln in enumerate(ls) if "deny file-read*" in ln and q in ln]
        write = [i for i, ln in enumerate(ls) if "deny file-write*" in ln and q in ln]
        assert read and write, name
        allows = [i for i, ln in enumerate(ls) if ln.lstrip().startswith("(allow") and "default" not in ln]
        assert all(min(read[0], write[0]) < a for a in allows)


def test_writes_are_allowed_only_for_the_scope_list_and_scratch() -> None:
    text = profile_for(scope(writable=("/proj/work", "/proj/other")), Path("/tmp/s"))
    allowed = [ln for ln in lines(text) if "allow file-write*" in ln]
    joined = " ".join(allowed)
    for p in ("/proj/work", "/proj/other", "/tmp/s"):
        assert f'(subpath "{p}")' in joined
    assert '(subpath "/")' not in text
    assert "/h/.margin" not in joined


def test_everything_else_is_write_denied_with_require_not() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    assert "(deny file-write* (require-not (require-any" in text
    assert '(literal "/dev/null")' in text and '(literal "/dev/tty")' in text and '(regex #"^/dev/fd/")' in text


def test_the_scratch_folder_is_writable() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    assert '(subpath "/tmp/s")' in text


def test_private_reads_are_allowed_after_the_data_folder_read_deny() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    ls = lines(text)
    deny = max(i for i, ln in enumerate(ls) if "deny file-read*" in ln and "regex" not in ln)  # the job-state denies (C-265) come after the allows on purpose
    allow = [i for i, ln in enumerate(ls) if "allow file-read*" in ln and "/h/.margin/workspaces/w/chats/a" in ln]
    assert allow and allow[0] > deny


def test_deny_write_extra_comes_last_among_file_rules() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    ls = lines(text)
    code = first(text, '(deny file-write* (subpath "/code/margin"))')
    assert code > max(i for i, ln in enumerate(ls) if "allow file-write*" in ln or "allow file-read*" in ln)


def test_network_and_launch_routes_are_denied() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    for rule in (
        "(deny network-outbound (remote unix-socket))",
        '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
        '(deny network-outbound (remote ip "localhost:*"))',
        "(deny appleevent-send)",
        "(deny lsopen)",
        '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))',
    ):
        assert rule in text


def test_no_folders_at_all_still_gives_a_valid_profile() -> None:
    text = profile_for(scope(writable=(), private=(), names=(), extra=()), Path("/tmp/s"))
    assert "deny file-write*" in text and "()" not in text


def test_duplicate_folders_are_listed_once() -> None:
    text = profile_for(scope(writable=("/proj/work", "/proj/work")), Path("/tmp/s"))
    once = profile_for(scope(), Path("/tmp/s"))
    assert text == once


@pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC) or shutil.which("true") is None, reason="sandbox-exec is not on this machine")
def test_the_profile_compiles_and_fences_for_real(tmp_path: Path) -> None:
    ok = tmp_path / "ok"
    secret = tmp_path / "data"
    scratch = tmp_path / "scratch"
    for d in (ok, secret, scratch):
        d.mkdir()
    (secret / "prefs.json").write_text("{}")
    s = FenceScope(cwd=ok, writable=(ok.resolve(),), readable_private=(), data_names=(secret.resolve(),), deny_write_extra=())
    prof = profile_for(s, scratch.resolve())
    run = lambda cmd: subprocess.run([SANDBOX_EXEC, "-p", prof, "/bin/sh", "-c", cmd], capture_output=True, text=True, cwd=ok)  # noqa: E731
    assert run("/usr/bin/true").returncode == 0
    assert run(f"echo x > '{ok}/f'").returncode == 0
    assert run(f"echo x >> '{secret}/prefs.json'").returncode != 0
    assert run(f"cat '{secret}/prefs.json'").returncode != 0
    assert run(f"echo x > '{tmp_path}/outside'").returncode != 0
    assert run(f"echo x > '{scratch}/t'").returncode == 0
    assert (secret / "prefs.json").read_text() == "{}"


@pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")
def test_work_inside_the_data_folder_still_works_and_its_neighbours_do_not(tmp_path: Path) -> None:
    data = (tmp_path / "data").resolve()
    data.mkdir()
    work, mine, other = data / "chats" / "a" / "work", data / "chats" / "a", data / "chats" / "b"
    for d in (work, other, tmp_path / "scratch"):
        d.mkdir(parents=True)
    (mine / "rules.md").write_text("mine")
    (other / "rules.md").write_text("theirs")
    s = FenceScope(cwd=work, writable=(work,), readable_private=(mine,), data_names=(data,), deny_write_extra=())
    prof = profile_for(s, (tmp_path / "scratch").resolve())
    run = lambda cmd: subprocess.run([SANDBOX_EXEC, "-p", prof, "/bin/sh", "-c", cmd], capture_output=True, text=True, cwd=work)  # noqa: E731
    assert run("echo x > f && cat f").returncode == 0
    assert run(f"cat '{mine}/rules.md'").stdout == "mine"
    assert run(f"cat '{other}/rules.md'").returncode != 0
    assert run(f"echo x > '{mine}/rules.md'").returncode != 0


def test_unix_socket_deny_comes_before_the_mdns_allow_and_the_localhost_deny() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    a = text.index("(deny network-outbound (remote unix-socket))")
    b = text.index('(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))')
    c = text.index('(deny network-outbound (remote ip "localhost:*"))')
    assert a < b < c


@pytest.mark.parametrize("which", ["writable", "scratch"])
def test_slash_or_a_data_folder_name_as_writable_or_scratch_is_refused(which: str) -> None:
    for bad in ("/", "/h/.margin", "/h"):
        if which == "writable":
            with pytest.raises(ProfileError):
                profile_for(scope(writable=(bad,)), Path("/tmp/s"))
        else:
            with pytest.raises(ProfileError):
                profile_for(scope(), Path(bad))


def test_a_writable_folder_inside_a_data_folder_is_still_allowed_when_it_is_a_work_folder() -> None:
    text = profile_for(scope(writable=("/h/.margin/workspaces/w/chats/a/work",)), Path("/tmp/s"))
    assert "chats/a/work" in text


@pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")
def test_a_fenced_unix_socket_connect_fails_but_an_unfenced_one_works(tmp_path: Path) -> None:
    import socket

    ok = tmp_path / "ok"
    ok.mkdir()
    sock_path = "/tmp/fp-" + str(os.getpid()) + ".sock"
    srv = socket.socket(socket.AF_UNIX)
    srv.bind(sock_path)
    srv.listen(16)
    try:
        code = f"import socket,sys; print('ALIVE', flush=True); c=socket.socket(socket.AF_UNIX); c.connect({sock_path!r}); print('CONNECTED')"
        plain = subprocess.run(["/usr/bin/python3", "-c", code], capture_output=True, text=True)
        assert "CONNECTED" in plain.stdout  # positive control: the connect works without the fence
        s = FenceScope(cwd=ok, writable=(ok.resolve(),), readable_private=(), data_names=((tmp_path / "d").resolve(),), deny_write_extra=())
        prof = profile_for(s, (tmp_path / "scratch").resolve())
        fenced = subprocess.run([SANDBOX_EXEC, "-p", prof, "/usr/bin/python3", "-c", code], capture_output=True, text=True, cwd=ok)
        assert "ALIVE" in fenced.stdout, fenced.stderr  # the interpreter itself ran inside the fence, so a failed connect is the fence's doing
        assert "CONNECTED" not in fenced.stdout and fenced.returncode != 0
    finally:
        srv.close()
        os.unlink(sock_path)
