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
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args: object) -> None:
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
                    self._send({"plain_text_response": f"ran {body['tool']}"})
                else:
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
    names = [d["function"]["name"] for d in agent_cli.tool_definitions(model.url)]
    assert "secret_tool" not in names and "read_file" in names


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
    model = make([call("get_info")] * 10)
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
