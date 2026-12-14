"""Change the chat model safely: switch.json and the three rules that keep the person from ever being left without a model (docs/plans/change-model.md 3.6).

The desktop app does the restart (desktop/services/model-switch.js). This module is the store's half: it decides whether a switch may start, remembers what to go back to,
and says in plain words how it ended.

  prepare(id)   refuses before touching anything (unknown, not verified, already in use, a switch or download or scheduled task running, too big for this Mac's memory,
                no disk room, no way back); otherwise saves switch.json (`pending`, with the OLD and the NEW values of MODEL_FILE, MTP_FILE and MMPROJ_FILE) and THEN
                writes the new values to server.env, in one locked write (model_env.restore). A crash anywhere after the first write leaves a pending record to recover from.
  commit()      only after the new model answered. Refused unless server.env still holds the new values.
  rollback(why) puts the OLD values back, byte for byte for those keys (every other line of server.env stays). Safe to call twice.
  ack()         the person has seen the outcome (Home shows it once).

A switch never deletes a model file. `state` is `pending`, `done` or `rolled-back`; the last one stays in switch.json (with `seen`) so Home can say what happened after the page reloaded.
The drafter and vision file come with the model: a target without them removes MTP_FILE / MMPROJ_FILE, so a drafter that belongs to another model is never left behind.
Logs (`models`): ids, bytes, seconds and a short reason code. Never a path, never a log line.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from pathlib import Path

from . import model_catalog, model_env, model_fit, sourcelog
from .firstrun_state import FirstRun, env_lock, has_gguf_magic, safe_name, write_atomic
from .models_installed import Entry, Manifest, active_model, size_of

VERSION = 1
PENDING, DONE, ROLLED_BACK = "pending", "done", "rolled-back"
STATES = (PENDING, DONE, ROLLED_BACK)
KEYS = model_env.KEYS

# The reason is a code from this list, never free text: the words are ours, so a log line or a path can never reach the screen.
REASONS = {
    "exited": "The model stopped while it was loading.",
    "never-answered": "It did not answer in time.",
    "failing": "It loaded but could not answer.",
    "memory": "It needed more memory than was free. A smaller context (Systems > Chat model > Configure) may help.",
    "too-new": "It needs a newer llama.cpp than the one Margin has.",
    "unreadable": "The model file could not be read.",
    "interrupted": "Margin was closed in the middle of the change.",
    "cancelled": "The change was stopped.",
    "restart": "Margin could not restart the chat model.",
    "other": "",
}
Keys = dict[str, str]
View = dict[str, object]


class SwitchRefused(Exception):
    """The switch cannot start (or finish). `status` is 400 for a request that cannot work, 409 when something else is in the way; the words are for the person."""

    def __init__(self, status: int, words: str) -> None:
        super().__init__(words)
        self.status = status
        self.words = words


def _keys_ok(raw: object) -> bool:
    return isinstance(raw, dict) and all(k in KEYS and safe_name(v) for k, v in raw.items())


def _side_ok(raw: object) -> bool:
    return isinstance(raw, dict) and isinstance(raw.get("id"), str) and isinstance(raw.get("label"), str) and _keys_ok(raw.get("keys"))


class ModelSwitch:
    def __init__(self, data_dir: Path, server_env: Path | None = None, jobs_running: Callable[[], list[str]] = lambda: [],
                 downloading: Callable[[], bool] = lambda: False, ram: Callable[[], float | None] = model_fit.ram_bytes,
                 free_disk: Callable[[Path], float | None] = model_fit.free_disk_bytes, clock: Callable[[], float] = time.time) -> None:
        self.data_dir = data_dir
        self.path = data_dir / "switch.json"
        self.server_env = server_env or FirstRun(data_dir).server_env
        self.jobs_running = jobs_running
        self.downloading = downloading
        self.ram = ram
        self.free_disk = free_disk
        self.clock = clock

    # ---- reading --------------------------------------------------------------------------------------------------------------
    def _read(self) -> dict | None:
        """switch.json when it is whole and valid; None when absent or damaged (a damaged record is never acted on: it is written atomically, so it only happens by hand)."""
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        ok = (isinstance(raw, dict) and raw.get("version") == VERSION and raw.get("state") in STATES and _side_ok(raw.get("from")) and _side_ok(raw.get("to"))
              and isinstance(raw.get("reason"), str) and isinstance(raw.get("seen"), bool) and isinstance(raw.get("at"), (int, float)))
        return raw if ok else None

    def pending(self) -> bool:
        """True while a switch is in the middle of being made: background model work steps aside and the retry countdown waits (model_gate.py, model_retry.py)."""
        record = self._read()
        return record is not None and record["state"] == PENDING

    def view(self) -> View | None:
        """The record for the page and the desktop app: ids, labels, the state, the reason code, the sentence and the plain file names (`keys`) that the desktop app
        needs to tell which model is answering. No folder path, and nothing written by llama-server."""
        record = self._read()
        if record is None:
            return None
        old, new = record["from"], record["to"]
        return {"state": record["state"], "from": {"id": old["id"], "label": old["label"]}, "to": {"id": new["id"], "label": new["label"]}, "reason": record["reason"],
                "sentence": self._sentence(record), "seen": record["seen"], "keys": {"from": old["keys"], "to": new["keys"]}}

    @staticmethod
    def _sentence(record: dict) -> str:
        old, new = record["from"]["label"], record["to"]["label"]
        if record["state"] == PENDING:
            return f"Margin is switching to {new}."
        if record["state"] == DONE:
            return f"Margin is now using {new}."
        return f"{new} did not start, so Margin went back to {old}. {REASONS.get(record['reason'], '')}".strip()

    # ---- the way in -----------------------------------------------------------------------------------------------------------
    def prepare(self, model_id: object) -> View:
        """Refuse, or save the way back and write the new values. Returns the view (state `pending`) plus `band` (good or tight) and `warning`."""
        # A download and the scheduler are asked BEFORE any file lock is taken, as models_delete.py does: a finishing download holds the manager's own lock and then waits for
        # the server.env lock (to name its file there), so asking it while holding that file lock would be the same two locks in the opposite order (a 10 s freeze, then a
        # stale-broken lock and a lost write). A download that starts after this look cannot change the outcome: downloads are refused while a switch is pending (downloads_api.py).
        downloading, jobs = self.downloading(), self.jobs_running()
        with env_lock(self.path), env_lock(self.server_env):  # server.env is read AND written under its own lock, as the plan says: nothing can change it between the reads and the write
            if self.pending():
                raise SwitchRefused(409, "Margin is already changing the model.")
            manifest = Manifest(self.data_dir, self.server_env)
            installed = manifest.entries()
            target = next((e for e in installed if e["id"] == model_id), None) if isinstance(model_id, str) else None
            if target is None:
                raise SwitchRefused(400, "Margin does not have that model installed.")
            old = self._current(manifest, installed)
            label = str(target["label"])
            files = target["files"]
            assert isinstance(files, list)
            if old["keys"].get("MODEL_FILE") == files[0]:
                raise SwitchRefused(409, f"{label} is already the model Margin is using.")
            keys = self._usable(manifest, target)
            if downloading:
                raise SwitchRefused(409, "A model is downloading. Try again when it has finished.")
            if jobs:
                raise SwitchRefused(409, "A scheduled task is using the model. Try again when it finishes.")
            band = self._fits(target)
            now = self.clock()
            record = {"version": VERSION, "state": PENDING, "at": now, "from": old, "to": {"id": target["id"], "label": label, "keys": keys}, "reason": "", "seen": False}
            try:
                write_atomic(self.path, self._dump(record))  # the way back is on disk BEFORE anything else changes
                model_env.restore_locked(self.server_env, dict(keys))
            except (OSError, ValueError):
                self.path.unlink(missing_ok=True)
                raise SwitchRefused(409, "Margin could not save the new model setting, so nothing was changed.") from None
        if self.downloading():  # a download that began between the first look and the record (downloads are refused from here on): asked with no file lock held, then the switch is withdrawn
            self._withdraw(record)
            raise SwitchRefused(409, "A model is downloading. Try again when it has finished.")
        sourcelog.write("models", "switch.start", id=str(target["id"]), bytes=int(str(target["bytes"])), band=band)
        view = self.view() or {}
        return {**view, "band": band, "warning": "Tight: replies may be slow" if band == "tight" else ""}

    def _withdraw(self, record: dict) -> None:
        """Take back a switch that was only just prepared (the one with this `at` and still pending): the old keys go back and the record goes, as if it had never started."""
        with env_lock(self.path):
            saved = self._read()
            if saved is None or saved["state"] != PENDING or saved["at"] != record["at"]:
                return
            try:
                model_env.restore(self.server_env, dict(record["from"]["keys"]))
            except (OSError, ValueError):
                # server.env may still name the NEW model: never record "rolled back" over that. The record stays pending, and the usual recovery puts the old values back.
                sourcelog.write("models", "switch.withdraw_failed", id=record["to"]["id"])
                return
            self.path.unlink(missing_ok=True)
        sourcelog.write("models", "switch.withdrawn", id=record["to"]["id"])

    def _current(self, manifest: Manifest, installed: list[Entry]) -> dict:
        """What the model is NOW, as the keys to go back to: server.env's own (MODEL_FILE must name a file that is there), else the model run.sh last loaded
        (a found model has no MODEL_FILE: it is pinned by name, so going back never depends on how files sort). Refuses when neither is known."""
        bound = model_env.read_bound(self.server_env)
        name = bound.get("MODEL_FILE")
        if name is not None:
            entry = manifest.find_by_file(name)
            if (manifest.models / name).is_file():
                return {"id": str(entry["id"]) if entry else name[: -len(".gguf")], "label": str(entry["label"]) if entry else name[: -len(".gguf")], "keys": dict(bound)}
            raise SwitchRefused(409, "The model Margin is using now is missing, so Margin cannot go back to it if the new one fails. Set up a model instead.")
        running = active_model(self.data_dir, installed)
        entry = next((e for e in installed if e["id"] == running["id"]), None) if running and running["id"] else None
        if entry is None or not isinstance(entry["files"], list) or not (manifest.models / str(entry["files"][0])).is_file():
            raise SwitchRefused(409, "Margin cannot tell which model is running now, so it cannot go back to it if the new one fails.")
        keys: Keys = {"MODEL_FILE": str(entry["files"][0])}
        for key, field in (("MTP_FILE", "drafter"), ("MMPROJ_FILE", "vision")):
            extra = entry.get(field)
            if isinstance(extra, dict) and (manifest.models / str(extra["name"])).is_file():
                keys[key] = str(extra["name"])
        return {"id": str(entry["id"]), "label": str(entry["label"]), "keys": keys}

    def _usable(self, manifest: Manifest, target: Entry) -> Keys:
        """The keys for the target, after checking its files are all there. A model Margin downloaded must have passed its checksum (`verified`); one the person
        brought (`own`) or Margin found has no checksum to check, so it must be a GGUF file that is really there. A drafter or vision file that is gone is left out,
        and so is a downloaded one that was never checked or is not the size it was. -> the keys."""
        label = str(target["label"])
        files = target["files"]
        assert isinstance(files, list)
        if target["source"] == "catalog" and target["verified"] is not True:
            raise SwitchRefused(400, f"{label} has not been checked yet, so Margin will not switch to it.")
        for name in files:
            if not (manifest.models / str(name)).is_file():
                raise SwitchRefused(400, f"A file of {label} is missing. Download it again from Models.")
        if not has_gguf_magic(manifest.models / str(files[0])):
            raise SwitchRefused(400, f"{label} is not a model file Margin can load.")
        if target["source"] == "catalog" and size_of(manifest.models, [str(n) for n in files]) != target["bytes"]:
            raise SwitchRefused(400, f"{label} is not the size it was when it was checked. Download it again from Models.")
        keys: Keys = {"MODEL_FILE": str(files[0])}
        for key, field in (("MTP_FILE", "drafter"), ("MMPROJ_FILE", "vision")):
            extra = target.get(field)
            if isinstance(extra, dict):
                name = str(extra["name"])
                size = size_of(manifest.models, [name])
                if not (manifest.models / name).is_file():
                    sourcelog.write("models", "switch.extra_missing", id=str(target["id"]), part=field)
                elif target["source"] == "catalog" and (extra.get("verified") is not True or size != extra["bytes"]):
                    sourcelog.write("models", "switch.extra_unchecked", id=str(target["id"]), part=field)
                else:
                    keys[key] = name
        return keys

    def _fits(self, target: Entry) -> str:
        """The ONE fit rule (model_catalog.band_of_bytes, the same call the catalog, the download guard and the first-run chooser make): the model's own bytes, and the 2,000,000,000-byte
        cache allowance inside it already stands for the drafter, the vision file and the context cache, so their bytes are NOT added again."""
        label, size = str(target["label"]), int(str(target["bytes"]))
        ram, disk = self.ram(), self.free_disk(self.data_dir)
        if not model_catalog.usable_reading(ram, False) or not model_catalog.usable_reading(disk, True):
            raise SwitchRefused(400, model_catalog.UNREADABLE_WORDS)
        assert ram is not None and disk is not None
        band = model_catalog.band_of_bytes(size, ram)
        if band == "too-big":
            raise SwitchRefused(400, f"{label} needs more memory than this Mac has, so Margin did not switch.")
        if disk < model_catalog.MARGIN:
            need = round((model_catalog.MARGIN - disk) / 1e9, 1)
            raise SwitchRefused(400, f"There is not enough free disk space to switch safely. Free about {need} GB and try again.")
        return band

    # ---- the way out ----------------------------------------------------------------------------------------------------------
    def commit(self) -> View:
        """The new model answered: the switch is done. Refused unless it is pending AND server.env still holds the new values (something else changed them: do not claim success)."""
        with env_lock(self.path), env_lock(self.server_env):
            record = self._read()
            if record is None or record["state"] != PENDING:
                raise SwitchRefused(409, "No model change is waiting to be finished.")
            if model_env.read_bound(self.server_env) != record["to"]["keys"]:
                raise SwitchRefused(409, "The model setting changed while Margin was switching, so Margin did not finish the switch.")
            self._save({**record, "state": DONE})
        sourcelog.write("models", "switch.ok", id=record["to"]["id"], seconds=round(self.clock() - record["at"]))
        return self.view() or {}

    def rollback(self, reason: object = "other") -> View:
        """Put the OLD values back and say what happened. Calling it again after it worked changes nothing. Refused once the switch was committed."""
        code = reason if isinstance(reason, str) and reason in REASONS else "other"
        with env_lock(self.path):
            record = self._read()
            if record is None:
                raise SwitchRefused(409, "No model change is waiting to be undone.")
            if record["state"] == DONE:
                raise SwitchRefused(409, "The model change was already finished.")
            if record["state"] == ROLLED_BACK:
                return self.view() or {}  # already undone: no second write, and the first reason stays
            try:
                model_env.restore(self.server_env, dict(record["from"]["keys"]))
            except (OSError, ValueError):
                raise SwitchRefused(409, "Margin could not put the old model setting back. Open Systems > Chat model to check it.") from None
            if record["state"] == PENDING:
                self._save({**record, "state": ROLLED_BACK, "reason": code, "seen": False})
                sourcelog.write("models", "switch.rollback", id=record["to"]["id"], reason=code, seconds=round(self.clock() - record["at"]))
        return self.view() or {}

    def ack(self) -> View | None:
        """The person has seen how it ended: Home stops showing it."""
        with env_lock(self.path):
            record = self._read()
            if record is not None and record["state"] != PENDING and not record["seen"]:
                self._save({**record, "seen": True})
        return self.view()

    def _save(self, record: dict) -> None:
        write_atomic(self.path, self._dump(record))

    @staticmethod
    def _dump(record: dict) -> bytes:
        return (json.dumps(record, indent=2, sort_keys=True) + "\n").encode("utf-8")
