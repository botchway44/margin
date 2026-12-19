import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import runlog
from chatstore.db import Store
from chatstore.server import make_server


def test_an_event_is_one_json_line_with_a_time_a_kind_and_the_data(tmp_path: Path):
    event = runlog.append(tmp_path, "request_failed", "conv-1", {"status": 400, "roles": ["user", "assistant", "assistant"]})
    files = list(tmp_path.glob("app-*.jsonl"))
    assert len(files) == 1
    line = json.loads(files[0].read_text().strip())
    assert line == event and line["kind"] == "request_failed" and line["conv"] == "conv-1"
    assert line["data"]["roles"][-2:] == ["assistant", "assistant"] and "T" in line["t"]


def test_long_values_are_cut_so_a_log_line_can_never_hold_a_chat(tmp_path: Path):
    e = runlog.append(tmp_path, "x", None, {"message": "a" * 5000, "deep": {"a": {"b": {"c": {"d": 1}}}}, "many": list(range(500))})
    assert len(e["data"]["message"]) < runlog.MAX_VALUE_CHARS + 20 and "[+" in e["data"]["message"]
    assert len(e["data"]["many"]) == 40 and e["data"]["deep"]["a"]["b"] == "[too deep]"


@pytest.mark.parametrize("bad", ["", "Bad Kind", "../x", "x" * 60, "1abc"])
def test_a_bad_kind_is_refused(tmp_path: Path, bad):
    with pytest.raises(ValueError):
        runlog.append(tmp_path, bad, None, {})


def test_a_bad_conversation_id_is_refused(tmp_path: Path):
    with pytest.raises(ValueError):
        runlog.append(tmp_path, "x", "../../etc", {})


def test_tail_returns_the_newest_in_order_and_can_filter(tmp_path: Path):
    for i in range(5):
        runlog.append(tmp_path, "compaction.ok" if i % 2 else "request_failed", f"c{i % 2}", {"i": i})
    assert [e["data"]["i"] for e in runlog.tail(tmp_path, 3)] == [2, 3, 4]
    assert [e["data"]["i"] for e in runlog.tail(tmp_path, 10, kind="compaction")] == [1, 3]
    assert [e["data"]["i"] for e in runlog.tail(tmp_path, 10, conv_id="c0")] == [0, 2, 4]


def test_each_day_has_its_own_file_and_files_older_than_two_weeks_are_deleted(tmp_path: Path):
    now = time.time()
    old = tmp_path / "app-2020-01-01.jsonl"
    old.write_text("{}\n")
    import os
    os.utime(old, (now - 20 * 86400, now - 20 * 86400))
    runlog.append(tmp_path, "x", None, {}, now=now)  # a new day's first event prunes
    assert not old.exists() and len(list(tmp_path.glob("app-*.jsonl"))) == 1


def _http(server, method, path, body=None, content_type="application/json"):
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=None if body is None else json.dumps(body).encode(),
                                 headers={"content-type": content_type} if body is not None else {}, method=method)
    with urllib.request.urlopen(req) as r:
        return r.status, json.load(r)


def test_over_http(tmp_path: Path):
    server = make_server(Store(":memory:"), log_dir=tmp_path)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert _http(server, "POST", "/api/log", {"kind": "compaction.failed", "convId": "c1", "data": {"error": "boom"}})[0] == 200
        events = _http(server, "GET", "/api/log?tail=10&kind=compaction")[1]
        assert len(events) == 1 and events[0]["data"]["error"] == "boom"
        with pytest.raises(urllib.error.HTTPError) as e:
            _http(server, "POST", "/api/log", {"kind": "Bad Kind"})
        assert e.value.code == 400
        with pytest.raises(urllib.error.HTTPError) as e:  # a web page cannot write log lines with a simple POST
            _http(server, "POST", "/api/log", {"kind": "x"}, content_type="text/plain")
        assert e.value.code == 415
    finally:
        server.shutdown()
