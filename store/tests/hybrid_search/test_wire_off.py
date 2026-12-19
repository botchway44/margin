"""Slice S4: OFF means identical, on the real HTTP routes (C-445 plan 2.7). The golden replies (written before S3) are compared with what the routes SEND, byte for byte across a
store with no indexer, one with hybrid off, one forced off by the environment, and one that is on while the model fails. No reply gains a field."""

from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import urlencode

from golden_replies import TURNS, msg
from repo_paths import TESTS
from wire_fakes import Rig, TopicEmbedder, rig

from chatstore.chatdirs import ChatDirs
from chatstore.episodes import search_episodes

HTTP_GOLDEN = json.loads((TESTS / "hybrid_search" / "fixtures" / "golden_http_off.json").read_text())
QUERIES = ("train Accra", "hotel", "rice", "nothing matches this", "tomato OR onions")


def seed(r: Rig) -> None:
    for conv, turns in TURNS.items():
        r.store.put("messages", [msg(f"{conv}-{n}", conv, role, text, 1000 + n) for n, (role, text) in enumerate(turns)])
        r.store.put("conversations", [{"id": conv, "name": f"chat about {conv}", "lastModified": 1}])
    r.store.put("messages", [msg("tool-1", "c1", "tool", "tool output about Accra", 2000)])
    for conv, turns in TURNS.items():
        r.notebook.sync(conv, [{"id": f"{conv}-{n}", "role": role, "content": text, "timestamp": 1000 + n} for n, (role, text) in enumerate(turns)])


def paths(r: Rig) -> list[str]:
    """Every read the slice may have touched, as the routes are called."""
    out: list[str] = []
    for q in QUERIES:
        out += [
            "/api/search/messages?" + urlencode({"q": q}),
            "/api/search/messages?" + urlencode({"q": q, "limit": "1"}),
            "/api/search/messages?" + urlencode({"q": q, "group": "chat"}),
            "/api/search/messages?" + urlencode({"q": q, "hl": "1"}),
            "/api/search/messages?" + urlencode({"q": q, "conv": "c2", "from": "1000", "to": "5000"}),
            "/api/notebook?" + urlencode({"conv": "c1", "what": "search", "q": q}),
            "/api/notebook?" + urlencode({"conv": "c2", "what": "search", "q": q}),
        ]
    cursor = r.store.search_messages("hotel OR train OR Accra", limit=1)["nextCursor"]
    assert cursor
    out.append("/api/search/messages?" + urlencode({"q": "hotel OR train OR Accra", "limit": "1", "cursor": cursor}))
    for conv in TURNS:
        out += [f"/api/notebook?conv={conv}&what=index", f"/api/notebook?conv={conv}&what=page&page=1", f"/api/notebook?conv={conv}&what=resume"]
    return out


def bodies(tmp_path: Path, on: bool, indexer: bool = True, env: dict[str, str] | None = None, embedder: TopicEmbedder | None = None) -> dict[str, bytes]:
    with rig(tmp_path, on=on, indexer=indexer, env=env, embedder=embedder) as r:
        seed(r)
        return {p: r.get(p)[1] for p in paths(r)}


def search_paths(r: Rig) -> list[str]:
    return [p for p in paths(r) if "what=index" not in p and "what=page" not in p and "what=resume" not in p]


def test_the_routes_answer_the_replies_the_code_before_the_slice_gave_with_hybrid_off(tmp_path: Path) -> None:
    """fixtures/golden_http_off.json was written by the code of the commit BEFORE S4 (`python test_wire_off.py <out.json>`), through the same routes."""
    with rig(tmp_path, on=False) as r:
        seed(r)
        got = {p: r.json(p) for p in search_paths(r)}
    assert got == HTTP_GOLDEN
    assert len(got) > 30


def test_the_notebook_reads_that_are_not_a_search_equal_the_notebook_itself(tmp_path: Path) -> None:
    with rig(tmp_path, on=False) as r:
        seed(r)
        for conv in TURNS:
            assert r.json(f"/api/notebook?conv={conv}&what=index") == {"index": r.notebook.index(conv)}
            assert r.json(f"/api/notebook?conv={conv}&what=page&page=1") == {"page": r.notebook.page(conv, "1")}


def test_off_is_byte_identical_whatever_made_it_off(tmp_path: Path) -> None:
    folders = []
    for name in ("none", "off", "env", "failing"):
        folder = tmp_path / name
        folder.mkdir()
        folders.append(folder)
    nothing = bodies(folders[0], on=False, indexer=False)  # no indexer at all: the store as it was before the slice
    off = bodies(folders[1], on=False)  # an indexer, the pref is off
    forced = bodies(folders[2], on=True, env={"MARGIN_SEARCH": "fts"})  # the pref is on, the environment says words
    broken = TopicEmbedder()
    broken.fail = "the embedding model file is missing"
    failing = bodies(folders[3], on=True, embedder=broken)  # on, but the model never answers: words alone
    assert nothing == off == forced == failing
    assert len(nothing) > 30


def test_no_reply_gains_a_field_when_off(tmp_path: Path) -> None:
    with rig(tmp_path, on=False) as r:
        seed(r)
        for p in paths(r):
            body = r.json(p)
            if p.startswith("/api/search/messages"):
                assert set(body) == {"items", "nextCursor", "hasMore"}
                assert all(list(item) == ["id", "convId", "kind", "role", "timestamp", "snippet", "score"] for item in body["items"])
            elif "what=search" in p:
                assert set(body) == {"found", "episodes"}
                assert all(list(hit) == ["page", "score", "snippet"] for hit in body["found"])
            else:
                assert len(body) == 1  # index, page or resume: one key


def test_episodes_in_the_notebook_reply_are_the_ones_the_episode_search_gives(tmp_path: Path) -> None:
    with rig(tmp_path, on=False) as r:
        seed(r)
        dirs = ChatDirs.at(tmp_path / "data")
        for q in QUERIES:
            assert r.json("/api/notebook?" + urlencode({"conv": "c1", "what": "search", "q": q}))["episodes"] == search_episodes(dirs, "c1", q, known=r.store.knows)


def test_off_starts_no_embedder_and_asks_no_question(tmp_path: Path) -> None:
    embedder = TopicEmbedder()
    with rig(tmp_path, on=False, embedder=embedder) as r:
        seed(r)
        for p in paths(r):
            r.get(p)
    assert embedder.queries == [] and embedder.seen == [] and embedder.closed == 0


if __name__ == "__main__":
    import sys
    import tempfile

    with tempfile.TemporaryDirectory() as tmp, rig(Path(tmp), on=False, indexer=False) as writer:
        seed(writer)
        Path(sys.argv[1]).write_text(json.dumps({p: writer.json(p) for p in search_paths(writer)}, indent=1, sort_keys=True) + "\n")
