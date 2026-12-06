import json
import stat
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.providers import Providers, ProviderError, build_input
from chatstore.server import make_server

MESSAGES = [{"role": "user", "content": "The secret word is BANANA-7731."}, {"role": "assistant", "content": "Noted."}]


def script(tmp_path: Path, name: str, body: str) -> str:
    path = tmp_path / name
    path.write_text("#!/bin/bash\n" + body)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return str(path)


def fake_claude(tmp_path: Path, reply="CLAUDE SUMMARY", error=False) -> str:
    payload = json.dumps({"result": reply, "is_error": error})
    return script(tmp_path, "claude", f"echo \"$@\" > {tmp_path}/claude.args\ncat > {tmp_path}/claude.stdin\necho '{payload}'\n")


def fake_codex(tmp_path: Path, reply="CODEX SUMMARY") -> str:
    # codex writes its last message to the file named after -o
    return script(tmp_path, "codex", f"echo \"$@\" > {tmp_path}/codex.args\ncat > {tmp_path}/codex.stdin\n"
                  f"while [ $# -gt 0 ]; do if [ \"$1\" = \"-o\" ]; then echo '{reply}' > \"$2\"; fi; shift; done\n")


def make(tmp_path: Path, **bins) -> Providers:
    return Providers(tmp_path / "cfg" / "summarizer.json", tmp_path / "run", local_available=True, binaries=bins)


def test_the_default_is_the_local_small_model_or_the_chat_model(tmp_path: Path):
    assert make(tmp_path).current()["provider"] == "local-small"
    assert Providers(tmp_path / "c.json", tmp_path / "run", local_available=False).current()["provider"] == "chat-model"


def test_an_outside_provider_needs_the_allow_external_flag(tmp_path: Path):
    p = make(tmp_path, claude=fake_claude(tmp_path))
    with pytest.raises(ValueError, match="off this machine"):
        p.choose("claude", "sonnet")
    assert p.current()["provider"] == "local-small"  # nothing was saved
    assert p.choose("claude", "sonnet", allow_external=True) == {"provider": "claude", "model": "sonnet", "allowExternal": True}
    assert make(tmp_path, claude=fake_claude(tmp_path)).current()["provider"] == "claude"  # it is remembered


def test_a_saved_outside_choice_without_the_flag_is_not_trusted(tmp_path: Path):
    p = make(tmp_path)
    p.config_path.parent.mkdir(parents=True)
    p.config_path.write_text(json.dumps({"provider": "claude", "model": "opus"}))  # hand-edited, no allowExternal
    assert p.current()["provider"] == "local-small"


@pytest.mark.parametrize("bad", ["--help", "a b", "x;rm -rf /", "$(id)", "", "a" * 100])
def test_a_model_name_cannot_carry_a_command_or_an_option(tmp_path: Path, bad):
    p = make(tmp_path, claude=fake_claude(tmp_path))
    if bad == "":  # no model means the provider's default: allowed
        assert p.choose("claude", "", True)["model"] == ""
        return
    with pytest.raises(ValueError):
        p.choose("claude", bad, True)


def test_unknown_providers_and_unavailable_ones_are_refused(tmp_path: Path):
    p = make(tmp_path)
    with pytest.raises(ValueError, match="unknown"):
        p.choose("rm -rf", "", True)
    p2 = Providers(tmp_path / "c.json", tmp_path / "run", local_available=True, binaries={})
    p2.binaries = {}
    import shutil
    if not shutil.which("codex"):
        with pytest.raises(ValueError, match="not available"):
            p2.choose("codex", "", True)


def test_claude_is_run_without_tools_from_a_clean_folder_and_sees_the_conversation(tmp_path: Path):
    p = make(tmp_path, claude=fake_claude(tmp_path))
    text, who = p.summarize("claude", "sonnet", MESSAGES, "Summarize it.")
    assert text == "CLAUDE SUMMARY" and who == "claude:sonnet"
    args = (tmp_path / "claude.args").read_text()
    assert "-p" in args and "--tools" in args and "--model sonnet" in args and "--no-session-persistence" in args
    sent = (tmp_path / "claude.stdin").read_text()
    assert "BANANA-7731" in sent and "Summarize it." in sent


def test_codex_is_run_read_only_and_its_last_message_is_the_summary(tmp_path: Path):
    p = make(tmp_path, codex=fake_codex(tmp_path))
    text, who = p.summarize("codex", "", MESSAGES, "Summarize it.")
    assert text == "CODEX SUMMARY" and who == "codex:default"
    args = (tmp_path / "codex.args").read_text()
    assert "exec" in args and "-s read-only" in args and "--ephemeral" in args and "-m" not in args.split()
    assert "BANANA-7731" in (tmp_path / "codex.stdin").read_text()
    p.summarize("codex", "gpt-5", MESSAGES, "x")
    assert "-m gpt-5" in (tmp_path / "codex.args").read_text()


def test_failures_become_provider_errors(tmp_path: Path):
    with pytest.raises(ProviderError, match="said"):
        make(tmp_path, claude=fake_claude(tmp_path, reply="rate limited", error=True)).summarize("claude", "", MESSAGES, "x")
    with pytest.raises(ProviderError, match="nothing"):
        make(tmp_path, claude=fake_claude(tmp_path, reply="  ")).summarize("claude", "", MESSAGES, "x")
    failing = script(tmp_path, "claude", "echo not logged in >&2\nexit 1\n")
    with pytest.raises(ProviderError, match="not logged in"):
        make(tmp_path, claude=failing).summarize("claude", "", MESSAGES, "x")


def test_the_instruction_comes_before_and_after_the_conversation():
    text = build_input(MESSAGES, "Do X.")
    assert text.index("Do X.") < text.index("BANANA-7731") < text.rindex("Do X.")


def _call(server, method, path, body=None, content_type="application/json"):
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=None if body is None else json.dumps(body).encode(),
                                 headers={"content-type": content_type} if body is not None else {}, method=method)
    with urllib.request.urlopen(req) as r:
        return r.status, json.load(r)


def test_over_http_the_choice_decides_who_writes_the_summary(tmp_path: Path):
    providers = make(tmp_path, claude=fake_claude(tmp_path), codex=fake_codex(tmp_path))
    server = make_server(Store(":memory:"), providers=providers)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    ask = {"messages": MESSAGES, "prompt": "Summarize."}
    try:
        status, body = _call(server, "GET", "/api/summarizer")
        assert body["provider"] == "local-small" and {p["id"] for p in body["providers"]} == {"local-small", "chat-model", "claude", "codex"}
        assert next(p for p in body["providers"] if p["id"] == "claude")["leavesMachine"] is True
        with pytest.raises(urllib.error.HTTPError) as e:  # refused without the flag
            _call(server, "POST", "/api/summarizer", {"provider": "claude", "model": "sonnet"})
        assert e.value.code == 400
        _call(server, "POST", "/api/summarizer", {"provider": "claude", "model": "sonnet", "allowExternal": True})
        assert _call(server, "POST", "/api/summarize", ask)[1]["summary"] == "CLAUDE SUMMARY"
        _call(server, "POST", "/api/summarizer", {"provider": "codex", "allowExternal": True})
        assert _call(server, "POST", "/api/summarize", ask)[1]["summary"] == "CODEX SUMMARY"
        _call(server, "POST", "/api/summarizer", {"provider": "chat-model"})
        with pytest.raises(urllib.error.HTTPError) as e:  # the page falls back to the chat model itself
            _call(server, "POST", "/api/summarize", ask)
        assert e.value.code == 503 and json.load(e.value)["fallback"] is True
        with pytest.raises(urllib.error.HTTPError) as e:
            _call(server, "POST", "/api/summarizer", {"provider": "chat-model"}, content_type="text/plain")
        assert e.value.code == 415
    finally:
        server.shutdown()


def test_each_writer_says_how_much_conversation_one_summary_request_may_carry(tmp_path: Path):
    """The small local model has its own fixed window, so a bigger chat window must not raise its limit."""
    described = {p["id"]: p["inputTokens"] for p in make(tmp_path).describe()["providers"]}
    assert described["chat-model"] is None  # the page uses the chat model's own window
    assert described["local-small"] == 24_000  # about 75% of the small model's 32,768-token window
    assert described["claude"] > described["local-small"] and described["codex"] > described["local-small"]
