"""Private data is generic: any tool that comes from a linked account or an outside server is kept out of the notebook, the saved
episodes and the exported traces, unless its connector declared it public. No vendor is named anywhere in the rule."""

import json
from pathlib import Path

from chatstore import traces
from chatstore.chatdirs import ChatDirs
from chatstore.connectors import Connector, default_registry, tool_definition
from chatstore.episodes import save_episode
from chatstore.notebook import Notebook
from chatstore.privacy import PRIVATE_MARK, ToolPrivacy, ToolTraffic, redact_private_tool_output
from chatstore.toolcalls import parse_tool_calls


class ChatApp(Connector):
    """A made-up team chat (nothing like Google). It never says whether it is private."""

    id = "teamchat"
    label = "Team chat"
    description = "Reads one channel."

    def tools(self):
        return [tool_definition("channel_history", "Read a channel.", {"channel": {"type": "string"}}, ["channel"])]


class Weather(Connector):
    id = "weather"
    label = "Weather"
    description = "Public forecasts."
    private_data = False

    def tools(self):
        return [tool_definition("forecast", "A forecast.", {"city": {"type": "string"}}, ["city"])]


def privacy() -> ToolPrivacy:
    return ToolPrivacy.from_registry(default_registry(extra=(ChatApp(), Weather())))


def messages():
    calls = json.dumps([{"id": "c1", "type": "function", "function": {"name": "channel_history", "arguments": "{\"channel\": \"HR-LAYOFFS\"}"}},
                        {"id": "c2", "type": "function", "function": {"name": "forecast", "arguments": "{\"city\": \"Accra\"}"}},
                        {"id": "c3", "type": "function", "function": {"name": "mystery_tool", "arguments": "{\"q\": \"UNDECLARED-ARG\"}"}}])
    return [
        {"id": "u1", "role": "user", "content": "check things", "timestamp": 1_700_000_000_000},
        {"id": "a1", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 1_700_000_001_000},
        {"id": "t1", "role": "tool", "content": "SECRET-CHANNEL-TEXT", "toolCallId": "c1", "timestamp": 1_700_000_002_000},
        {"id": "t2", "role": "tool", "content": "SUNNY-31C", "toolCallId": "c2", "timestamp": 1_700_000_003_000},
        {"id": "t3", "role": "tool", "content": "UNDECLARED-OUTPUT", "toolCallId": "c3", "timestamp": 1_700_000_004_000},
    ]


def test_a_private_tool_that_is_not_google_is_masked_in_the_notebook_and_a_public_one_is_kept(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path), private_tool=privacy().is_private)
    nb.sync("c-1", messages())
    log = (tmp_path / "chats" / "c-1" / "notebook" / "log.jsonl").read_text()
    page = nb.page("c-1", 1)
    for secret in ("SECRET-CHANNEL-TEXT", "HR-LAYOFFS"):
        assert secret not in log and secret not in page
    assert PRIVATE_MARK in page
    assert "SUNNY-31C" in page and "Accra" in page  # declared public: kept, arguments too
    assert "## Tool call: channel_history" in page  # the name of what was called stays: it is the order of events


def test_a_tool_nobody_declared_is_private(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path), private_tool=privacy().is_private)
    nb.sync("c-1", messages())
    everything = (tmp_path / "chats" / "c-1" / "notebook" / "log.jsonl").read_text() + nb.page("c-1", 1)
    assert "UNDECLARED-OUTPUT" not in everything and "UNDECLARED-ARG" not in everything
    assert ChatApp.private_data is True and Connector.private_data is True  # forgetting to say fails safe
    assert privacy().is_private("never_heard_of_it") and privacy().is_private("")


def test_declared_public_tools_are_exactly_the_ones_that_said_so() -> None:
    registry = default_registry(extra=(ChatApp(), Weather()))
    public = registry.public_tool_names()
    assert "forecast" in public and "channel_history" not in public
    assert {"sandbox_run", "update_notes"} <= public  # the sandbox and a task's own notes
    assert not {"gmail_read", "calendar_list"} & public
    assert "browser_open" not in public  # the public web and the signed-in browser use the same tool names: a name shared with a private connector stays private
    assert all(registry.get(c).private_data for c in ("google", "signed_in_browser"))  # accounts and a signed-in browser: private


def test_the_google_tools_stay_private_because_their_connector_says_so(tmp_path: Path) -> None:
    google = default_registry().get("google")
    assert google is not None and google.private_data and "gmail_read" in google.tool_names()
    for name in google.tool_names():
        assert privacy().is_private(name), name
    nb = Notebook(ChatDirs.at(tmp_path))  # the default privacy, as the store runs it
    calls = json.dumps([{"id": "g1", "function": {"name": "gmail_read", "arguments": "{\"id\": \"m9\"}"}}])
    nb.sync("c-1", [{"id": "a1", "role": "assistant", "content": "", "toolCalls": calls}, {"id": "t1", "role": "tool", "content": "MAIL-BODY", "toolCallId": "g1"}])
    assert "MAIL-BODY" not in nb.page("c-1", 1) and "m9" not in nb.page("c-1", 1)


def test_a_call_cut_in_the_middle_by_the_size_limit_is_still_masked(tmp_path: Path) -> None:
    calls = json.dumps([{"id": "c1", "type": "function", "function": {"name": "channel_history", "arguments": "x" * 9000 + "LATE-SECRET"}}])
    nb = Notebook(ChatDirs.at(tmp_path), private_tool=privacy().is_private)
    nb.sync("c-1", [{"id": "a1", "role": "assistant", "content": "", "toolCalls": calls}])
    assert "LATE-SECRET" not in (tmp_path / "chats" / "c-1" / "notebook" / "log.jsonl").read_text()


def test_redaction_returns_a_new_record_and_leaves_the_input_alone() -> None:
    names: dict[str, str] = {}
    call = ToolTraffic("assistant", "", json.dumps([{"id": "c1", "type": "function", "function": {"name": "channel_history", "arguments": "{}"}}]), "")
    out = redact_private_tool_output(call, names, privacy().is_private)
    assert parse_tool_calls(out.tool_calls)[0]["function"]["arguments"] == PRIVATE_MARK and "{}" in call.tool_calls
    result = redact_private_tool_output(ToolTraffic("tool", "SECRET", "", "c1"), names, privacy().is_private)
    assert result.text == PRIVATE_MARK


def test_saved_episodes_keep_the_words_but_not_a_private_tools_output(tmp_path: Path) -> None:
    paths = save_episode(ChatDirs.at(tmp_path), "conv-1", 1, [
        {"role": "assistant", "content": "looking", "toolCalls": messages()[1]["toolCalls"]},
        {"role": "tool", "content": "SECRET-CHANNEL-TEXT", "toolCallId": "c1"},
        {"role": "tool", "content": "SUNNY-31C", "toolCallId": "c2"},
        {"role": "user", "content": "remember BANANA"},
    ], "s", private_tool=privacy().is_private)
    text = Path(paths["transcript"]).read_text()
    assert "SECRET-CHANNEL-TEXT" not in text and PRIVATE_MARK in text and "SUNNY-31C" in text and "BANANA" in text
    off = save_episode(ChatDirs.at(tmp_path), "conv-2", 1, [{"role": "assistant", "content": "", "toolCalls": messages()[1]["toolCalls"]},
                                                {"role": "tool", "content": "SECRET-CHANNEL-TEXT", "toolCallId": "c1"}], "s",
                       keep_private=False, private_tool=privacy().is_private)
    assert "SECRET-CHANNEL-TEXT" in Path(off["transcript"]).read_text()  # the person turned the rule off


def test_exported_traces_use_the_same_answer(monkeypatch) -> None:
    from chatstore import privacy as module

    monkeypatch.setattr(module, "_current", privacy())
    added = []

    class Spy:
        def add(self, span):
            added.append(span)

    monkeypatch.setattr(traces, "_exporter", Spy())
    record = {"started": 1.0, "finished": 2.0, "status": "ok", "steps": [{"tool": "channel_history", "args": "A-SECRET", "result": "R-SECRET"}, {"tool": "forecast", "args": "B-PUBLIC", "result": "S-PUBLIC"}]}
    traces.emit_job_run({"id": "j", "name": "n"}, record)
    flat = json.dumps(added, default=str)
    assert "(private)" in flat and "R-SECRET" not in flat and "A-SECRET" not in flat
    assert "S-PUBLIC" in flat and "B-PUBLIC" in flat  # the public tool's step is exported as before


def test_mixing_private_data_with_outside_tools_is_always_allowed() -> None:
    registry = default_registry(headless=object(), sandbox=object(), signed_in=object(), google=object())
    grants = [{"connector": "web"}, {"connector": "sandbox"}, {"connector": "signed_in_browser"}, {"connector": "google", "accounts": ["a@x.com"]}]
    assert registry.excluded(registry.clean(grants)) == set()
    assert [c.id for c, _g in registry.effective(registry.clean(grants))] == ["web", "sandbox", "signed_in_browser", "google"]


def test_the_built_in_file_and_shell_tools_are_public_and_the_account_and_browser_tools_are_not() -> None:
    from chatstore.chat_tools import PUBLIC_CHAT_TOOLS

    built_in = {"read_file", "write_file", "edit_file", "file_glob_search", "grep_search", "exec_shell_command", "background_task", "get_info"}
    assert built_in <= PUBLIC_CHAT_TOOLS
    still_private = {"search_chats", "read_media", "gmail_read", "gmail_search", "calendar_list", "drive_read", "sheets_read", "sheets_search", "sheets_info", "browser_open", "browser_click", "schedule_create"}
    assert not still_private & PUBLIC_CHAT_TOOLS
    for name in built_in:
        assert not privacy().is_private(name), name
    for name in still_private:
        assert privacy().is_private(name), name
