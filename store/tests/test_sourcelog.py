"""Every part of Margin writes its own readable log, with no secrets and no content, and the Logs panel reads only the listed files."""
import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import runlog, sourcelog
from chatstore.agent_run import AgentRunner
from chatstore.db import Store
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server

from test_sandbox_unit import make as make_sandbox
from test_schedule import make as make_scheduler, settle, yes


@pytest.fixture
def logs(tmp_path: Path):
    folder = tmp_path / "logs"
    sourcelog.configure(folder)
    yield folder
    sourcelog.configure(None)


def lines_of(folder: Path, name: str) -> list[str]:
    path = folder / name
    return path.read_text().splitlines() if path.exists() else []


# ---- the writers --------------------------------------------------------------------------------------------

def test_a_scheduler_run_writes_start_and_finish_lines_with_the_outcome(tmp_path, logs):
    sched, clock, _, _ = make_scheduler(tmp_path)
    job = yes(sched, sched.create("Morning mail", "read my mail and tell me secrets", "every 1h")["id"])
    sched.run_now(job["id"])
    settle(sched)
    text = "\n".join(lines_of(logs, "scheduler.log"))
    assert f"run.start job={job['id']}" in text and f"run.finish job={job['id']}" in text and "status=ok" in text
    assert "seconds=" in text and "Morning mail" in text
    assert "read my mail" not in text and "did it" not in text  # the prompt and the answer are content


def test_a_scheduler_failure_a_skip_and_an_approval_are_each_logged(tmp_path, logs):
    def boom(job, stop):
        return RunResult("error", error="the model server said no")

    sched, clock, _, _ = make_scheduler(tmp_path, runner=boom)
    job = yes(sched, sched.create("a", "p", "every 1h")["id"])
    sched.run_now(job["id"])
    settle(sched)
    sched.update(job["id"], name="renamed")  # un-approves it
    sched._execute(job["id"], "schedule", threading.Event())  # its turn comes while it is unapproved
    text = "\n".join(lines_of(logs, "scheduler.log"))
    assert "job.approved" in text and "status=error" in text and "run.skipped" in text


def test_a_sandbox_run_writes_the_program_the_exit_code_and_the_time_but_not_the_command(tmp_path, logs):
    sb = make_sandbox(tmp_path)
    header = "Author" + "ization: Bea" + "rer " + "abcdef" + "123456"  # built at run time: no secret-shaped literal in the tree
    sb.run(f"curl -H '{header}' https://example.com/private?q=my-secret-plan")
    text = "\n".join(lines_of(logs, "sandbox.log"))
    assert "run.finish" in text and "program=curl" in text and "exit=0" in text and "seconds=" in text
    assert "Bearer" not in text and "abcdef123456" not in text and "my-secret-plan" not in text and "example.com" not in text


def test_the_sandbox_logs_a_machine_that_could_not_start(tmp_path, logs):
    sb = make_sandbox(tmp_path, behaviour="down")
    with pytest.raises(Exception):
        sb.run("ls")
    assert "run.failed" in "\n".join(lines_of(logs, "sandbox.log"))


def test_a_secret_looking_value_never_reaches_a_log_file(logs):
    # synthetic values, put together at run time so no secret-shaped string is written in this file (the secret scan would flag it)
    aws = "AK" + "IA" + "ABCDEFGHIJKLMNOP"
    secrets_ = ["s" + "k-" + "abcdefghijklmnop1234", "gh" + "p_" + "a1" * 18, "ey" + "JhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.sig", "Bea" + "rer " + "abcdef12345678",
                "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8", "pass" + "word=hunter2", "https://user:" + "pw12345@host.test/x", aws]
    for value in secrets_:
        sourcelog.write("sandbox", "run.finish", note=value, error=f"failed: {value} end")
    sourcelog.write("sandbox", "run.finish", prompt="the whole prompt", body="a chat message", token="plain", output="stuff", command="rm -rf x")
    text = "\n".join(lines_of(logs, "sandbox.log"))
    for value in (secrets_[0], "gh" + "p_", "ey" + "JhbGci", "abcdef12345678", "A1b2C3d4", "hunter2", "pw12345", aws, "whole prompt", "chat message", "plain", "stuff", "rm -rf"):
        assert value not in text, value
    assert "[redacted]" in text


def test_a_line_is_one_readable_line_even_if_a_value_has_newlines(logs):
    sourcelog.write("sandbox", "run.finish", name="two\nlines\r\nhere", n=3, ok=True, took=1.234)
    (only,) = lines_of(logs, "sandbox.log")
    assert only.endswith('name="two lines here" n=3 ok=yes took=1.2') and sourcelog.STAMP.match(only) and " sandbox run.finish " in only


def test_nothing_is_written_until_a_folder_is_chosen_or_for_a_source_the_store_does_not_write(tmp_path):
    sourcelog.configure(None)
    sourcelog.write("sandbox", "x")  # no folder: nothing, no error
    sourcelog.configure(tmp_path)
    try:
        sourcelog.write("store", "x")  # store.log belongs to run.sh
        sourcelog.write("../../etc/passwd", "x")
        assert list(tmp_path.iterdir()) == []
    finally:
        sourcelog.configure(None)


def test_a_log_file_has_a_size_cap_and_keeps_one_old_copy(tmp_path, logs, monkeypatch):
    monkeypatch.setattr(sourcelog, "MAX_BYTES", 2000)
    for i in range(200):
        sourcelog.write("sandbox", "run.finish", job=i, pad="x" * 40)
    size = (logs / "sandbox.log").stat().st_size
    assert size < 2000 + 200 and (logs / "sandbox.log.1").exists()
    assert not (logs / "sandbox.log.2").exists()


def test_an_update_writes_its_kind_and_job_but_not_its_title_or_body(tmp_path, logs):
    from chatstore.updates import Updates

    Updates(tmp_path / "u.json").add("j-12345678", "Mail", "Title with a body", "the body of the update", "report")
    text = "\n".join(lines_of(logs, "updates.log"))
    assert "updates add" in text and "job=j-12345678" in text and "kind=report" in text and "the body of the update" not in text and "Title with a body" not in text


def test_a_tool_call_in_a_job_run_logs_the_tool_the_outcome_and_the_time_only(tmp_path, logs):
    runner = AgentRunner("http://127.0.0.1:1")
    runner.call_tool("no_such_tool", {"q": "private words"}, {"access": []})
    text = "\n".join(lines_of(logs, "tools.log"))
    assert "tool.call" in text and "tool=no_such_tool" in text and "ok=no" in text and "private words" not in text


# ---- reading --------------------------------------------------------------------------------------------------

def test_a_page_reads_the_end_of_a_file_and_pages_upwards_without_loading_it_all(tmp_path):
    path = tmp_path / "big.log"
    path.write_text("".join(f"2026-12-09T10:00:00 sandbox n={i}\n" for i in range(50_000)))  # about 1.7 MB
    first = sourcelog.page(path, 100)
    assert first["lines"][-1].endswith("n=49999") and len(first["lines"]) == 100 and first["before"] is not None
    second = sourcelog.page(path, 100, first["before"])
    assert second["lines"][-1].endswith("n=49899") and second["lines"][0].endswith("n=49800")
    rest = path.stat().st_size
    walked, cursor = 0, first["before"]
    while cursor is not None:
        got = sourcelog.page(path, 2000, cursor)
        walked += len(got["lines"])
        cursor = got["before"]
    assert walked + 100 == 50_000 and rest > 1_000_000


def test_the_all_view_merges_the_timed_sources_by_time(tmp_path, logs):
    logs.mkdir(parents=True, exist_ok=True)
    (logs / "scheduler.log").write_text("2026-12-09T10:00:01 scheduler a\n2026-12-09T10:00:05 scheduler c\n")
    (logs / "sandbox.log").write_text("2026-12-09T10:00:03 sandbox b\n")
    (logs / "store.log").write_text("no time here\n")
    runlog.append(logs, "compaction.ok", "c1", {"n": 1}, now=time.mktime((2026, 12, 9, 10, 0, 4, 0, 0, -1)))
    got = sourcelog.merged(logs, 50)
    assert [x.split()[1] for x in got] == ["scheduler", "sandbox", "app", "scheduler"]
    assert "compaction.ok" in got[2] and "conv=c1" in got[2]


def _server(tmp_path: Path, logs: Path):
    server = make_server(Store(str(tmp_path / "c.db")), 0, log_dir=logs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"


def test_the_sources_and_tail_routes_list_and_read_only_listed_files(tmp_path, logs):
    logs.mkdir(parents=True, exist_ok=True)
    (logs / "scheduler.log").write_text("2026-12-09T10:00:01 scheduler run.start job=j-1\n")
    (tmp_path / "secret.txt").write_text("do not read me")
    server, base = _server(tmp_path, logs)
    try:
        with urllib.request.urlopen(base + "/api/logs/sources") as r:
            sources = {s["id"]: s for s in json.load(r)["sources"]}
        assert {"app", "scheduler", "sandbox", "browser", "tools", "summaries", "updates", "store", "model", "services"} <= set(sources)
        assert sources["scheduler"]["size"] > 0 and sources["sandbox"]["size"] == 0
        with urllib.request.urlopen(base + "/api/logs/tail?file=scheduler") as r:
            assert json.load(r)["lines"] == ["2026-12-09T10:00:01 scheduler run.start job=j-1"]
        with urllib.request.urlopen(base + "/api/logs/tail?file=all") as r:
            assert len(json.load(r)["lines"]) == 1
        for bad in ("../secret.txt", "..%2Fsecret.txt", "/etc/passwd", "scheduler.log", "scheduler.log.1", "secret.txt", "%2e%2e%2f%2e%2e%2fetc%2fpasswd"):
            with pytest.raises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(base + f"/api/logs/tail?file={bad}")
            assert e.value.code == 400, bad
        with pytest.raises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(base + "/api/logs/tail?file=scheduler&before=abc")
        assert e.value.code == 400
    finally:
        server.shutdown()


def test_the_signed_in_browser_and_the_summary_writer_log_the_action_the_outcome_and_the_time(tmp_path, logs):
    from chatstore.bridge import SignedInBrowser

    SignedInBrowser().run({"action": "snapshot", "url": "https://private.example/inbox"})  # the browser is not open: a refusal is still a line
    text = "\n".join(lines_of(logs, "browser.log"))
    assert "call.failed" in text and "kind=signed-in" in text and "action=snapshot" in text and "private.example" not in text
    server, base = _server(tmp_path, logs)
    try:
        request = urllib.request.Request(base + "/api/summarize", data=json.dumps({"messages": [{"role": "user", "content": "my private chat"}], "prompt": "summarise"}).encode(),
                                         headers={"content-type": "application/json"}, method="POST")
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(request)  # no summary model is set up
    finally:
        server.shutdown()
    text = "\n".join(lines_of(logs, "summaries.log"))
    assert "summary.failed" in text and "turns=1" in text and "private chat" not in text


def test_follow_asks_only_for_what_was_written_since_and_waits_for_a_half_written_line(tmp_path):
    path = tmp_path / "x.log"
    path.write_text("one\ntwo\n")
    first = sourcelog.page(path, 50)
    assert first["lines"] == ["one", "two"] and first["end"] == 8
    with path.open("a") as f:
        f.write("three\nfou")  # the last line is still being written
    more = sourcelog.page(path, 50, after=first["end"])
    assert more["lines"] == ["three"] and more["end"] == 14
    with path.open("a") as f:
        f.write("r\n")
    assert sourcelog.page(path, 50, after=more["end"])["lines"] == ["four"]
    assert sourcelog.page(path, 50, after=path.stat().st_size)["lines"] == []
    path.write_text("fresh\n")  # rotated: shorter than the cursor
    again = sourcelog.page(path, 50, after=999)
    assert again["lines"] == ["fresh"] and again["reset"] is True


def test_a_big_gap_after_the_cursor_gives_only_the_newest_whole_lines(tmp_path):
    path = tmp_path / "x.log"
    path.write_text("".join(f"line {i}\n" for i in range(100_000)))
    got = sourcelog.page(path, 10, after=0)
    assert got["lines"][-1] == "line 99999" and len(got["lines"]) == 10


def test_program_of_logs_only_well_known_program_names_never_a_first_word_that_could_be_a_token():
    token_like = "sk-" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"  # built at run time: no secret-shaped literal in the tree
    assert sourcelog.program_of(f"{token_like} --flag") == "other"
    assert sourcelog.program_of(f"FOO=1 {token_like}") == "other"
    assert sourcelog.program_of("/tmp/not-a-known-program run") == "other"
    for known in ("ls", "cat", "git", "npm", "node", "python3", "uv", "pytest", "curl"):  # positive control: real programs still log by name
        assert sourcelog.program_of(f"{known} x") == known
    assert sourcelog.program_of("FOO=1 /usr/bin/git status") == "git"
    assert sourcelog.program_of("   ") == "?"
    assert token_like not in sourcelog.line("sandbox", "shell.run", {"program": sourcelog.program_of(f"{token_like} x")})
