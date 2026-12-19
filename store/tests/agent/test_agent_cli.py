"""The agent command line: tools run through the model server, behind the folder guard, one folder, no questions."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from chatstore import agent_cli
from chatstore.agent_cli import AgentError, Limits, run


class FakeModel:
    """A stand-in for llama-server: /tools lists and runs tools, /v1/chat/completions plays a script."""

    def __init__(self, script: list[dict]) -> None:
        self.script = list(script)
        self.ran: list[tuple[str, dict, str]] = []  # (tool, params, x-tool-cwd)
        self.sent_messages: list[list[dict]] = []
        self.result_text = ""
        self.summaries = 0
        self.auto_summary = False  # answer a summary request by itself, without using a script entry
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                pass

            def _send(self, body: object) -> None:
                data = json.dumps(body).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:
                self._send([{"tool": name, "definition": {"type": "function", "function": {"name": name, "parameters": {"type": "object", "properties": {}}}}} for name in agent_cli.TOOL_NAMES] + [{"tool": "secret_tool", "definition": {}}])

            def do_POST(self) -> None:
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path == "/tools":
                    owner.ran.append((body["tool"], body["params"], self.headers.get("x-tool-cwd", "")))
                    self._send({"plain_text_response": owner.result_text or f"ran {body['tool']}"})
                else:
                    if owner.auto_summary and body["messages"] and body["messages"][-1].get("content") == agent_cli.SUMMARY_PROMPT:  # a summary request, not a step
                        owner.summaries += 1
                        self._send({"choices": [{"message": {"role": "assistant", "content": "SUMMARY BY MODEL"}}]})
                        return
                    owner.sent_messages.append(body["messages"])
                    self._send({"choices": [{"message": owner.script.pop(0) if owner.script else {"role": "assistant", "content": "DONE out of script"}}]})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


def call(name: str, **args: object) -> dict:
    return {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "function": {"name": name, "arguments": json.dumps(args)}}]}


def done(text: str = "DONE all good") -> dict:
    return {"role": "assistant", "content": text}


@pytest.fixture
def world(tmp_path: Path):
    folder = tmp_path / "work"
    (folder / "tests").mkdir(parents=True)
    (folder / "src").mkdir()
    (folder / "src" / "a.py").write_text("x = 1\n")
    data = tmp_path / "data"
    data.mkdir()
    (data / "chats.db").write_text("private")
    limits = Limits(folder, ("tests/",), ("uv run pytest", "grep "), data, 6)
    made: list[FakeModel] = []

    def make(script: list[dict]) -> FakeModel:
        model = FakeModel(script)
        made.append(model)
        return model

    yield folder, data, limits, make, tmp_path / "t.log"
    for model in made:
        model.close()


def test_a_read_inside_the_folder_runs_with_the_folder_as_cwd_and_the_run_ends_done(world) -> None:
    folder, _, limits, make, log = world
    model = make([call("read_file", path="src/a.py"), done()])
    assert run("task", limits, log, model.url).startswith("DONE")
    assert model.ran == [("read_file", {"path": "src/a.py"}, str(folder))]
    assert "read_file" in log.read_text() and "ran read_file" in log.read_text()


def test_only_the_offered_tools_are_given_to_the_model(world) -> None:
    _, _, _, make, _ = world
    model = make([done()])
    listing = json.dumps(agent_cli.tool_definitions(model.url))
    assert "secret_tool" not in listing and "read_file" in listing


def test_a_path_outside_the_folder_is_refused_and_never_reaches_the_server(world, tmp_path: Path) -> None:
    _, _, limits, make, log = world
    other = tmp_path / "elsewhere"
    other.mkdir()
    (other / "x.txt").write_text("hi")
    model = make([call("read_file", path=str(other / "x.txt")), done()])
    run("task", limits, log, model.url)
    assert model.ran == []
    assert any("refused" in str(m.get("content")) for m in model.sent_messages[-1])


def test_the_stores_private_folder_is_blocked_even_through_a_link_inside_the_folder(world) -> None:
    folder, data, limits, make, log = world
    (folder / "src" / "link").symlink_to(data)
    model = make([call("read_file", path="src/link/chats.db"), call("read_file", path=str(data / "chats.db")), done()])
    run("task", limits, log, model.url)
    assert model.ran == []
    assert sum("the folder guard blocks this" in str(m.get("content")) for m in model.sent_messages[-1]) == 2


def test_a_write_must_land_under_a_write_ok_prefix(world) -> None:
    _, _, limits, make, log = world
    model = make([call("write_file", path="src/new.py", content="x"), call("write_file", path="tests/test_new.py", content="x"), done()])
    run("task", limits, log, model.url)
    assert [r[1]["path"] for r in model.ran] == ["tests/test_new.py"]


def test_the_shell_runs_only_allowed_prefixes_and_one_plain_command(world) -> None:
    _, _, limits, make, log = world
    model = make([call("exec_shell_command", command="rm -rf ."), call("exec_shell_command", command="grep a src/a.py && echo hi"), call("exec_shell_command", command="grep x src/a.py"), done()])
    run("task", limits, log, model.url)
    assert [r[1]["command"] for r in model.ran] == ["grep x src/a.py"]


def test_the_step_limit_ends_the_run_and_says_so(world) -> None:
    _, _, limits, make, log = world
    model = make([call("read_file", path="src/a.py", start_line=i) for i in range(10)])
    assert run("task", limits, log, model.url) == "LIMIT"
    assert len(model.ran) == limits.max_steps
    assert "step limit" in log.read_text()


def test_a_final_message_without_done_or_stuck_counts_as_stuck(world) -> None:
    _, _, limits, make, log = world
    model = make([done("I think it is fine")])
    assert run("task", limits, log, model.url).startswith("STUCK")


def test_an_unreachable_model_is_an_error_not_a_hang(world) -> None:
    _, _, limits, _, log = world
    with pytest.raises(AgentError):
        run("task", limits, log, "http://127.0.0.1:9")


def test_arguments_that_are_not_an_object_are_refused(world) -> None:
    _, _, limits, make, log = world
    bad = {"role": "assistant", "content": "", "tool_calls": [{"id": "c", "function": {"name": "read_file", "arguments": "[1]"}}]}
    model = make([bad, done()])
    run("task", limits, log, model.url)
    assert model.ran == []


def test_main_returns_zero_on_done_and_nonzero_otherwise(world) -> None:
    folder, data, _, make, log = world
    task = folder.parent / "task.txt"
    task.write_text("do it")
    base = ["--folder", str(folder), "--task", str(task), "--transcript", str(log), "--data-dir", str(data)]
    assert agent_cli.main([*base, "--model", make([done()]).url]) == 0
    assert agent_cli.main([*base, "--model", make([done("STUCK no idea")]).url]) == 1
    assert agent_cli.main(["--folder", str(folder / "missing"), "--task", str(task)]) == 2


def test_a_model_that_only_searches_is_told_once_to_start_writing(world) -> None:
    _, _, limits, make, log = world
    model = make([call("get_info")] * 5 + [done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 9), log, model.url)
    nudges = [m for batch in model.sent_messages[-1:] for m in batch if m.get("role") == "user" and "written nothing" in str(m.get("content"))]
    assert len(nudges) == 1


def test_no_nudge_once_a_file_was_written(world) -> None:
    _, _, limits, make, log = world
    model = make([call("write_file", path="tests/t.py", content="x")] + [call("get_info")] * 4 + [done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 9), log, model.url)
    assert not any("written nothing" in str(m.get("content")) for batch in model.sent_messages for m in batch)


def test_the_same_call_a_third_time_is_refused_and_not_run(world) -> None:
    _, _, limits, make, log = world
    model = make([call("read_file", path="src/a.py")] * 4 + [done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 9), log, model.url)
    assert len(model.ran) == agent_cli.MAX_SAME_CALL
    assert any("already ran this exact call" in str(m.get("content")) for m in model.sent_messages[-1])


def history(steps: int, size: int = 3000) -> list[dict[str, object]]:
    out: list[dict[str, object]] = [{"role": "system", "content": "s"}, {"role": "user", "content": "task"}]
    for i in range(steps):
        out.append({"role": "assistant", "content": "", "tool_calls": [{"id": str(i), "function": {"name": "read_file", "arguments": "{}"}}]})
        out.append({"role": "tool", "tool_call_id": str(i), "content": "x" * size})
    return out


def test_nothing_is_summarized_below_seventy_percent(world) -> None:
    _, _, _, make, _ = world
    model = make([])
    compactor = agent_cli.Compactor(model.url, 1_000_000)
    messages = history(10)
    assert compactor.prepare(messages) == messages and model.sent_messages == []


def test_past_the_threshold_older_steps_become_a_summary_and_the_cut_is_between_steps(world) -> None:
    _, _, _, make, _ = world
    model = make([{"role": "assistant", "content": "SUMMARY TEXT"}])
    compactor = agent_cli.Compactor(model.url, 10_000)
    messages = history(10)
    sent = compactor.prepare(messages)
    assert len(model.sent_messages) == 1  # one summary call
    assert sent[0]["role"] == "system" and "SUMMARY TEXT" in str(sent[1]["content"]) and agent_cli.SUMMARY_NOTE in str(sent[1]["content"])
    assert sent[2]["role"] != "tool"  # the kept part never starts with a tool result
    assert sent[2:] == messages[compactor.upto:]
    assert len(messages) == 22  # the stored history is not changed
    assert compactor.prepare(messages) == sent or len(model.sent_messages) == 1  # the summary is put in again without asking again


def test_a_failed_summary_sends_the_messages_as_they_were() -> None:
    compactor = agent_cli.Compactor("http://127.0.0.1:1", 10_000)
    messages = history(10)
    assert compactor.prepare(messages) == messages


def test_choose_cut_refuses_when_too_little_would_be_replaced() -> None:
    assert agent_cli.choose_cut(history(2, 100), 1, 10_000) is None


def test_a_run_with_memory_writes_progress_and_the_notebook_log(world, tmp_path: Path) -> None:
    _, _, limits, make, log = world
    memory = agent_cli.RunMemory(tmp_path / "mem", "job")
    model = make([call("get_info"), done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 6, memory=memory), log, model.url)
    assert (tmp_path / "mem" / "chats" / "cli-job" / "progress.md").exists()
    assert (memory.dirs.notebook(memory.conv) / "log.jsonl").exists()


def test_a_run_with_memory_writes_a_log_under_runs(world, tmp_path: Path) -> None:
    _, _, limits, make, log = world
    memory = agent_cli.RunMemory(tmp_path / "mem", "job")
    model = make([call("get_info"), done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 6, memory=memory), log, model.url)
    runs_folder = tmp_path / "mem" / "chats" / "cli-job" / "runs"
    assert runs_folder.is_dir()
    logs = list(runs_folder.iterdir())
    assert len(logs) == 1
    text = logs[0].read_text(encoding="utf-8")
    assert "task" in text
    assert "FINAL" in text


def test_a_run_without_memory_creates_no_runs_folder(world, tmp_path: Path) -> None:
    _, _, limits, make, log = world
    model = make([call("get_info"), done()])
    run("task", limits, log, model.url)
    runs_dirs = [p for p in tmp_path.rglob("*") if p.is_dir() and p.name == "runs"]
    assert runs_dirs == []


def test_a_second_run_carries_the_notes_of_the_first(world, tmp_path: Path) -> None:
    _, _, limits, make, log = world
    memory = agent_cli.RunMemory(tmp_path / "mem", "job")
    first = make([call("get_info"), done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 6, memory=memory), log, first.url)
    second = make([done()])
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 6, memory=memory), log, second.url)
    user = [m for m in second.sent_messages[0] if m.get("role") == "user"][0]
    assert "Your notes from the earlier run" in str(user["content"])


def test_the_compactor_tells_the_memory_what_it_replaced(world) -> None:
    _, _, _, make, _ = world
    model = make([{"role": "assistant", "content": "SUMMARY TEXT"}])
    seen: list[tuple[list[dict[str, object]], str]] = []
    compactor = agent_cli.Compactor(model.url, 10_000, lambda replaced, text: seen.append((replaced, text)))
    messages = history(10)
    compactor.prepare(messages)
    assert len(seen) == 1
    replaced, text = seen[0]
    assert text == "SUMMARY TEXT"
    assert replaced[0]["role"] == "user" and replaced[0]["content"] == "task"


def test_a_run_that_hits_the_step_limit_still_writes_its_progress(world, tmp_path: Path) -> None:
    _, _, limits, make, log = world
    memory = agent_cli.RunMemory(tmp_path / "mem", "lim")
    model = make([call("read_file", path="src/a.py", start_line=i) for i in range(5)])
    assert run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 3, memory=memory), log, model.url) == "LIMIT"
    assert "LIMIT" in memory.resume_text()


def test_a_run_that_outgrows_its_window_saves_an_episode_through_the_memory(world, tmp_path: Path) -> None:
    folder, _, limits, make, log = world
    memory = agent_cli.RunMemory(tmp_path / "mem", "big")
    model = make([call("read_file", path="src/a.py", start_line=i) for i in range(12)] + [done()])
    model.result_text = "z" * 3000
    model.auto_summary = True
    run("task", Limits(folder, limits.write_ok, limits.shell_ok, limits.data_dir, 14, window=6000, memory=memory), log, model.url)
    assert model.summaries >= 1
    assert "SUMMARY BY MODEL" in (memory.dirs.episodes(memory.conv) / "episode-01.summary.md").read_text()


def test_a_long_result_arrives_with_a_pointer_and_is_saved_in_the_private_folder(world) -> None:
    _, _, limits, make, log = world
    model = make([call("read_file", path="src/a.py"), done()])
    model.result_text = "q" * 20000
    run("task", limits, log, model.url)
    tool_message = next(m for m in model.sent_messages[-1] if m.get("role") == "tool")
    assert "output_read id=" in str(tool_message["content"]) and len(str(tool_message["content"])) < 8000
    assert any((log.parent / (log.stem + "-outputs")).iterdir())


def test_the_model_can_read_the_rest_of_a_long_result_with_output_read(world) -> None:
    _, _, limits, make, log = world
    model = make([call("read_file", path="src/a.py")])
    model.result_text = "r" * 20000
    run("task", Limits(limits.folder, limits.write_ok, limits.shell_ok, limits.data_dir, 1), log, model.url)
    saved = next((log.parent / (log.stem + "-outputs")).iterdir())
    second = make([call("output_read", id=saved.stem, offset=100, length=50), done()])
    run("task", limits, log, second.url)
    reply = next(m for m in second.sent_messages[-1] if m.get("role") == "tool")
    assert "r" * 20 in str(reply["content"])


def test_output_read_with_a_bad_id_is_a_plain_message(world) -> None:
    _, _, limits, make, log = world
    model = make([call("output_read", id="../nope"), done()])
    run("task", limits, log, model.url)
    assert "output_read" not in model.ran and any(m.get("role") == "tool" for m in model.sent_messages[-1])


def test_nothing_is_saved_in_the_real_data_folder(world, tmp_path: Path, monkeypatch) -> None:
    _, _, limits, make, log = world
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    model = make([call("read_file", path="src/a.py"), done()])
    model.result_text = "w" * 20000
    run("task", limits, log, model.url)
    assert list(home.rglob("*")) == []


def test_main_passes_the_memory_options_through(world, tmp_path: Path) -> None:
    folder, _, _, make, log = world
    task = tmp_path / "t.txt"
    task.write_text("do it")
    model = make([done()])
    assert agent_cli.main(["--folder", str(folder), "--task", str(task), "--transcript", str(log), "--model", model.url, "--memory-dir", str(tmp_path / "mem"), "--name", "m1", "--window", "9000"]) == 0
    assert (tmp_path / "mem" / "chats" / "cli-m1" / "progress.md").exists()
