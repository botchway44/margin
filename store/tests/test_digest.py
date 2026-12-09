"""digest.py: one html_to_text, email_latest, clip_with_ref and the saved outputs behind output_read."""

import os
import time
from pathlib import Path

import pytest

from chatstore import digest
from chatstore.digest import OutputStore, clip_with_ref, email_latest, html_to_text, output_read


@pytest.fixture
def outputs(tmp_path: Path):
    store = OutputStore(tmp_path / "outputs")
    digest.configure(store)
    yield store
    digest.configure(None)


LONG = "".join(f"line {i:05d} " + "w" * 20 + "\n" for i in range(1000))  # about 32,000 characters


def ref_id(text: str) -> str:
    marker = "[full text: output_read id="
    start = text.index(marker) + len(marker)
    return text[start:text.index("]", start)]


def test_short_text_is_returned_as_is_and_nothing_is_saved(outputs):
    assert clip_with_ref("short", 100) == "short"
    assert not outputs.root.exists() or not any(outputs.root.iterdir())


def test_long_text_keeps_head_and_tail_and_a_reference(outputs):
    out = clip_with_ref(LONG, 6000)
    assert out.startswith(LONG[:3000]) and LONG.rstrip()[-500:] in out
    assert len(out) < 6600
    assert "[full text: output_read id=" in out


def test_the_whole_text_can_be_read_back_in_pieces(outputs):
    out = clip_with_ref(LONG, 6000)
    ident = ref_id(out)
    rebuilt = ""
    offset = 0
    while True:
        piece = output_read(ident, offset, 5000)
        body = piece.rsplit("\n[", 1)[0]
        rebuilt += body
        offset += len(body)
        if piece.endswith("[end of text]"):
            break
    assert rebuilt == LONG
    assert (outputs.root / f"{ident}.txt").read_text() == LONG


def test_private_output_is_never_written_to_disk(outputs):
    out = clip_with_ref(LONG, 6000, private=True)
    ident = ref_id(out)
    assert not outputs.root.exists() or not any(outputs.root.iterdir())
    for path in outputs.root.parent.rglob("*"):
        if path.is_file():
            assert "line 00500" not in path.read_text(errors="ignore")
    assert output_read(ident, 0, 100).startswith("line 00000")  # still readable by the model while the store runs


def test_private_output_is_lost_when_the_store_restarts(tmp_path):
    first = OutputStore(tmp_path / "o")
    digest.configure(first)
    ident = ref_id(clip_with_ref(LONG, 6000, private=True))
    digest.configure(OutputStore(tmp_path / "o"))
    assert "no saved output" in output_read(ident, 0, 100).lower()
    digest.configure(None)


@pytest.mark.parametrize("bad", ["../etc/passwd", "..", "a/b", "a\\b", "", "x" * 200, "id.txt", "../../outside", "abc\x00def", "/abs/path", "ab cd"])
def test_a_bad_id_never_reaches_the_disk(outputs, tmp_path, bad):
    (tmp_path / "outside.txt").write_text("secret")
    (outputs.root).mkdir(parents=True, exist_ok=True)
    reply = output_read(bad, 0, 100)
    assert "secret" not in reply and "not a valid id" in reply


def test_an_unknown_but_valid_id_says_so(outputs):
    assert "no saved output" in output_read("abcdefghijklmnop", 0, 100).lower()


def test_offset_and_length_are_clamped(outputs):
    ident = ref_id(clip_with_ref(LONG, 6000))
    assert output_read(ident, -5, 10).startswith("line 00000")
    assert "past the end" in output_read(ident, 10**9, 10)
    assert len(output_read(ident, 0, 10**9)) <= digest.READ_MAX + 40
    assert len(output_read(ident, 0, 0)) > 0


def test_ids_are_random_and_filename_safe(outputs):
    ids = {ref_id(clip_with_ref(LONG, 6000)) for _ in range(20)}
    assert len(ids) == 20
    assert all(digest.valid_id(i) and len(i) >= 16 for i in ids)


def test_old_outputs_are_removed(outputs):
    ident = ref_id(clip_with_ref(LONG, 6000))
    path = outputs.root / f"{ident}.txt"
    old = time.time() - digest.MAX_AGE_SECONDS - 10
    os.utime(path, (old, old))
    keep = ref_id(clip_with_ref(LONG, 6000))
    outputs.cleanup()
    assert not path.exists() and (outputs.root / f"{keep}.txt").exists()


def test_the_folder_is_capped_in_size_oldest_first(tmp_path):
    store = OutputStore(tmp_path / "o", max_bytes=100_000)
    digest.configure(store)
    ids = []
    for n in range(8):
        ids.append(ref_id(clip_with_ref(LONG, 6000)))
        past = time.time() - (100 - n)
        os.utime(store.root / f"{ids[-1]}.txt", (past, past))
    store.cleanup()
    left = [p for p in store.root.glob("*.txt")]
    assert sum(p.stat().st_size for p in left) <= 100_000
    assert (store.root / f"{ids[-1]}.txt").exists() and not (store.root / f"{ids[0]}.txt").exists()
    digest.configure(None)


def test_default_folder_follows_the_configured_data_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "data"))
    digest.configure(None)
    ident = ref_id(clip_with_ref(LONG, 6000))
    assert (tmp_path / "data" / "cache" / "outputs" / f"{ident}.txt").exists()  # the pool is a cache (workspaces plan 4.1, ChatDirs.outputs)
    digest.configure(None)


def test_an_old_pool_in_the_data_dir_is_still_the_pool_until_the_cleanup_moves_it(tmp_path, monkeypatch):
    (tmp_path / "data" / "outputs").mkdir(parents=True)
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "data"))
    digest.configure(None)
    ident = ref_id(clip_with_ref(LONG, 6000))
    assert (tmp_path / "data" / "outputs" / f"{ident}.txt").exists() and not (tmp_path / "data" / "cache").exists()
    digest.configure(None)


# ---- html_to_text

PAGE = """<html><head><title> Hello  page </title><style>.x{}</style></head><body><nav>MENU</nav>
<h1>Big</h1><p>First <b>para</b> <a href="/rel">link</a>.</p><script>SCRIPT</script><ul><li>one</li></ul><footer>FOOT</footer></body></html>"""


def test_html_to_text_gives_title_text_and_links():
    title, text = html_to_text(PAGE, "https://e.com/a/")
    assert title == "Hello page"
    assert "# Big" in text and "- one" in text and "[https://e.com/rel]" in text
    assert "MENU" not in text and "SCRIPT" not in text and "FOOT" not in text


def test_html_to_text_can_leave_links_out():
    _, text = html_to_text(PAGE, "", links=False)
    assert "link" in text and "http" not in text


def test_there_is_only_one_html_to_text():
    from chatstore import google, webtools

    assert webtools.html_to_text is html_to_text
    src = Path(google.__file__).read_text()
    assert "class _Text" not in src and "def html_to_text" not in src


# ---- email_latest

THREAD = """Thanks, Friday works for me.

Best,
Ama

On Tue, 3 Nov 2026 at 10:00, Kofi Mensah <kofi@example.com> wrote:
> Can we move the meeting to Friday?
> Kofi
>
> On Mon, 2 Nov 2026 at 09:00, Ama <ama@example.com> wrote:
>> Meeting is Thursday at 3.
"""


def test_email_latest_drops_quoted_history_and_says_how_many(outputs):
    out = email_latest(THREAD)
    assert out.startswith("Thanks, Friday works for me.")
    assert "Can we move" not in out and "Meeting is Thursday" not in out
    assert "2 earlier messages" in out
    assert "output_read id=" in out
    assert "Can we move the meeting" in output_read(ref_id(out), 0, 5000)


def test_email_latest_drops_signature_and_forward_headers(outputs):
    text = "Short answer: yes.\n\n-- \nAma Owusu\nCEO, Acme\n\n-----Original Message-----\nFrom: Kofi\nSent: Monday\nTo: Ama\nSubject: Q\n\nOld question?\n"
    out = email_latest(text)
    assert out.startswith("Short answer: yes.") and "CEO, Acme" not in out and "Old question" not in out
    assert "1 earlier message" in out


def test_email_without_history_is_untouched(outputs):
    assert email_latest("Hello,\nplease send the file.\nKofi") == "Hello,\nplease send the file.\nKofi"
    assert not outputs.root.exists() or not any(outputs.root.iterdir())


def test_a_message_that_is_all_quote_is_kept_whole(outputs):
    quoted = "> only quoted text\n> more\n"
    assert email_latest(quoted) == quoted


def test_private_email_history_is_not_written_to_disk(outputs):
    out = email_latest(THREAD, private=True)
    assert "output_read id=" in out
    assert not outputs.root.exists() or not any(outputs.root.iterdir())
    assert "Can we move the meeting" in output_read(ref_id(out), 0, 5000)


# ---- the route the chat's output_read tool uses

def test_the_output_read_route_needs_the_page_token_and_serves_a_piece(tmp_path, outputs):
    import json
    import threading
    import urllib.error
    import urllib.request

    from chatstore.db import Store
    from chatstore.server import make_server

    server = make_server(Store(str(tmp_path / "c.db")), 0, {"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    ident = ref_id(clip_with_ref(LONG, 6000, private=True))

    def call(path: str, body: object | None, headers: dict[str, str]) -> tuple[int, dict]:
        req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=headers, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    try:
        json_header = {"content-type": "application/json"}
        assert call("/api/outputs/read", {"id": ident}, json_header)[0] == 403  # private text: no token, no read
        _, token = call("/api/ui-token", None, {"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
        headers = {**json_header, "x-margin-ui": token["token"]}
        code, reply = call("/api/outputs/read", {"id": ident, "offset": 0, "length": 50}, headers)
        assert code == 200 and reply["content"].startswith("line 00000")
        assert "not a valid id" in call("/api/outputs/read", {"id": "../../etc/passwd"}, headers)[1]["content"]
    finally:
        server.shutdown()


# ---- the job runner: a long result is no longer lost past 8,000 characters

class BigSandbox:
    def run(self, command, timeout=120, background=False):
        return {"exitCode": 0, "output": LONG, "timedOut": False}


def run_long_job(monkeypatch, private: bool):
    from chatstore import agent_run
    from test_schedule import FakeModel, call

    monkeypatch.setattr(agent_run, "is_private", lambda name: private)
    model = FakeModel([])

    # the second reply asks for the rest by id, read from the first result the model was given
    def replies(body):
        tool_texts = [m["content"] for m in body["messages"] if m["role"] == "tool"]
        if not tool_texts:
            return {"content": "", "tool_calls": [call("sandbox_run", {"command": "cat big"})]}
        if len(tool_texts) == 1:
            ident = ref_id(tool_texts[0])
            return {"content": "", "tool_calls": [call("output_read", {"id": ident, "offset": 20000, "length": 100}, "c2")]}
        return {"content": "done"}

    model.replies = replies
    result = agent_run.AgentRunner(model.url, BigSandbox(), None)({"name": "j", "prompt": "p"}, lambda: False)
    return result, model


def test_a_job_gets_head_tail_and_a_pointer_and_can_read_the_rest(monkeypatch, outputs):
    result, model = run_long_job(monkeypatch, private=False)
    assert result.status == "ok"
    tool_texts = [m["content"] for m in model.requests[-1]["messages"] if m["role"] == "tool"]
    assert len(tool_texts[0]) < 8200 and "[full text: output_read id=" in tool_texts[0]
    assert tool_texts[1].startswith(LONG[20000:20010]) and tool_texts[1].count("line") >= 3  # the part that used to be lost
    assert any(outputs.root.glob("*.txt"))
    assert "output_read" in {t["function"]["name"] for t in model.requests[0]["tools"]}


def test_a_private_tools_long_result_is_not_written_to_disk_by_a_job(monkeypatch, outputs):
    result, model = run_long_job(monkeypatch, private=True)
    assert result.status == "ok"
    assert not outputs.root.exists() or not any(outputs.root.iterdir())
    tool_texts = [m["content"] for m in model.requests[-1]["messages"] if m["role"] == "tool"]
    assert tool_texts[1].startswith(LONG[20000:20010])  # still readable while Margin runs
