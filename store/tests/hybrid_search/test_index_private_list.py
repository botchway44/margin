"""The private chat list survives a damaged settings file (C-445 S3, second review, item 1). Real `Prefs`, real files, real restarts."""

from __future__ import annotations

import json
from pathlib import Path

from hybrid_index_fakes import Clock, HashEmbedder, message

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.hybrid_indexer import HybridIndexer
from chatstore.hybrid_stamp import IndexStamp
from chatstore.hybrid_worker import IndexWorker
from chatstore.notebook import PRIVATE_PREF, Notebook
from chatstore.prefs import Prefs

ENV = {"MARGIN_SEARCH": "hybrid"}


class Rig:
    def __init__(self, base: Path, damaged: bool = False) -> None:
        self.base = base
        if damaged:
            (base / "prefs.json").write_text("{half written")
        self.prefs = Prefs(base / "prefs.json")
        self.emb = HashEmbedder()
        self.logs: list[str] = []
        self.start()

    def start(self) -> None:
        """(Re)start the store process: a new Store, notebook and indexer over the same files."""
        self.store = Store(str(self.base / "chats.db"))
        self.nb = Notebook(ChatDirs.at(self.base / "data"), self.prefs)
        self.ix = HybridIndexer(self.store, self.nb.index_file, self.prefs.snapshot, lambda: self.emb, IndexStamp("m", "s"), idle=lambda: True, env=ENV, log=self.logs.append)
        self.worker = IndexWorker(self.ix.sources, self.emb, self.ix.is_private, lambda: True, self.logs.append, Clock(), hold=self.ix._holding)

    def drain(self) -> None:
        for _ in range(50):
            self.ix._sync_private()  # what the thread does before each step
            if not self.worker.step():
                break

    def leaked(self) -> bool:
        return any("zebra" in t for t in self.emb.seen)

    def damage(self) -> None:
        (self.base / "prefs.json").write_text("{half written")

    def list_private(self, *convs: str) -> None:
        self.prefs.set(PRIVATE_PREF, json.dumps(list(convs)))
        self.ix._sync_private()


def rig(tmp_path: Path, listed: list[str] | None = None) -> Rig:
    r = Rig(tmp_path)
    if listed is not None:
        r.list_private(*listed)
    return r


def put(r: Rig, conv: str, mid: str, text: str) -> None:
    r.store.put("messages", [message(mid, conv, text)])


def test_a3_damaged_at_runtime_then_an_unrelated_setting_is_saved(tmp_path: Path) -> None:
    r = rig(tmp_path, ["priv"])
    put(r, "priv", "p1", "private words zebra")
    r.drain()
    assert not r.leaked() and r.emb.seen == []
    r.damage()
    r.drain()
    r.prefs.set("Margin.theme", "dark")  # a fresh file with ONLY this key
    r.ix._sync_private()
    r.drain()
    assert r.ix.is_private("priv") and not r.leaked() and r.store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0


def test_a2_the_ui_saves_a_new_list_after_the_damage(tmp_path: Path) -> None:
    r = rig(tmp_path, ["priv"])
    put(r, "priv", "p1", "private words zebra")
    r.damage()
    r.drain()
    r.list_private("priv2")  # the UI held no list, adds one chat, saves
    put(r, "priv2", "q1", "priv2 zebra stuff")
    r.drain()
    assert r.ix.is_private("priv") and r.ix.is_private("priv2") and not r.leaked()


def test_b3_damaged_at_start_then_an_unrelated_save(tmp_path: Path) -> None:
    r = rig(tmp_path, ["priv"])
    r.store.close()
    r.damage()
    r.start()  # the store restarts with the file already damaged
    assert r.ix.is_private("priv")  # from the list it kept itself
    put(r, "priv", "p1", "private words zebra")
    put(r, "open", "o1", "open words")
    r.drain()
    r.prefs.set("Margin.theme", "dark")
    r.ix._sync_private()
    r.drain()
    assert r.ix.is_private("priv") and not r.leaked() and r.emb.seen == ["open words"]


def test_a_store_that_never_knew_a_list_and_starts_damaged_still_waits(tmp_path: Path) -> None:
    r = Rig(tmp_path, damaged=True)  # the very first start, and the file is already damaged
    put(r, "priv", "p1", "private words zebra")
    r.drain()
    assert r.emb.seen == [] and any("unknown" in line for line in r.logs)


def test_a_fresh_install_without_a_settings_file_is_not_damaged(tmp_path: Path) -> None:
    r = Rig(tmp_path)
    put(r, "open", "o1", "open words")
    r.drain()
    assert r.emb.seen == ["open words"] and r.logs == []
    assert r.prefs.snapshot()[1] == "fresh"


def test_a_genuine_removal_between_two_readable_snapshots_still_removes_and_requeues(tmp_path: Path) -> None:
    r = rig(tmp_path, ["priv", "other"])
    put(r, "priv", "p1", "private words zebra")
    put(r, "other", "x1", "other secret words")
    put(r, "open", "o1", "open words")
    r.drain()
    assert r.emb.seen == ["open words"]
    r.list_private("other")  # priv taken off by the person
    assert not r.ix.is_private("priv") and r.ix.is_private("other")
    r.drain()
    assert sorted(r.emb.seen) == ["open words", "private words zebra"] and not any("other secret" in t for t in r.emb.seen)  # no leak of the chat that stayed listed


def test_a_removal_is_still_honoured_after_a_restart(tmp_path: Path) -> None:
    r = rig(tmp_path, ["priv"])
    r.store.close()
    r.start()
    r.list_private()  # the list was readable before and is readable now: priv leaves
    assert not r.ix.is_private("priv")


def test_the_list_survives_a_restart_without_any_settings(tmp_path: Path) -> None:
    r = rig(tmp_path, ["priv"])
    r.store.close()
    (r.base / "prefs.json").unlink()
    r.start()
    assert r.ix.is_private("priv")


def test_b3_first_start_damaged_then_an_unrelated_save_still_waits_for_a_file_with_the_list(tmp_path: Path) -> None:
    r = Rig(tmp_path, damaged=True)
    put(r, "priv", "p1", "private words zebra")
    r.drain()
    r.prefs.set("Margin.theme", "dark")  # readable, but the key is missing: the old list is not known
    r.ix._sync_private()
    r.drain()
    assert r.emb.seen == [] and not r.leaked()
    r.list_private("priv")  # a file with the key
    r.drain()
    assert r.emb.seen == [] and r.ix.is_private("priv")
    put(r, "open", "o1", "open words")
    r.drain()
    assert r.emb.seen == ["open words"]


def test_an_upgrade_with_a_good_file_and_no_list_is_not_held(tmp_path: Path) -> None:
    (tmp_path / "prefs.json").write_text(json.dumps({"Margin.theme": "dark"}))
    r = Rig(tmp_path)
    put(r, "open", "o1", "open words")
    r.drain()
    assert r.emb.seen == ["open words"]


def test_the_status_says_why_the_worker_waits(tmp_path: Path) -> None:
    r = Rig(tmp_path, damaged=True)
    put(r, "priv", "p1", "private words zebra")
    assert r.ix.status()["waiting"] == "private-list-unknown" and r.ix.status()["queued_messages"] == 1
    r.list_private("priv")
    assert r.ix.status()["waiting"] is None
    ok = Rig(tmp_path / "ok") if (tmp_path / "ok").mkdir() is None else None
    assert ok is not None and ok.ix.status()["waiting"] is None
