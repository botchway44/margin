"""The first-run download queue, in one background thread (docs/plans/zero-setup-first-run.md sections 3 and 9, C-90).

DownloadManager downloads up to three catalog items, the chat model, then the summary helper, then the meaning-search model, each of one or more files (the Qwen4 shards),
through downloads.fetch, and reports a JSON-ready status the first-run page and Settings poll. The chat model goes to `models/`, the summary helper to
`models-summary/` and the meaning-search model (role `embedding`, C-445) to `models-embedding/` (so run.sh can never pick either as the chat model). Every file is checked against its sha256 BEFORE it gets its final name.
Item states (downloads_items.py): queued, downloading, paused, checking, done, failed, cancelled, skipped.
- The summary starts only after the chat model is `done`; a summary that fails, is skipped or is cancelled leaves the chat model `done` and chatting working.
- Pause, resume and cancel work per item (`role`), skip is for the summary. Pause keeps the .part; cancel can delete it.
- `firstrun.json` (firstrun_state.py) is saved at every change, so a store that was killed comes back "paused" with the bytes it had and `resume` continues, shard by shard.
- MODEL_FILE (with MTP_FILE and MMPROJ_FILE, which a model without them has removed) and models.json are written when the chat item is `done`; SUMMARY_FILE when the summary is, EMBEDDING_FILE when the meaning-search model is. A download started from Models (`use: false`, docs/plans/change-model.md S5) lists the model in models.json and never names it in server.env. Before it starts, a model Margin found by itself (no MODEL_FILE) is pinned by name (downloads_pin.py) and an older install's files are recorded (models_migrate.py): those are the only server.env writes, and they keep the running model. It never replaces a file the running or next model, or a pending switch, uses.
- A restored `done` item whose files are gone comes back `failed` ("The model file is gone"); choose_again() empties the queue so the person can choose again.
- Before each item starts the store checks the room again (what is left plus 2 GB); low disk anywhere pauses and keeps the part.
The fetch function, the clock and the free-space reading are injected so tests need no network and no sleeping.
"""

from __future__ import annotations

import shutil
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

from . import downloads, downloads_guard, downloads_pin, model_catalog, models_fit, models_migrate, models_protect, sourcelog
from .downloads import DownloadError, LowDisk, Paused
from .downloads_items import HOLDING, MARGIN, ROLES, RUNNING, TERMINAL, WORDS, Item
from . import model_env
from .firstrun_state import ENV_KEYS, FirstRun, safe_name
from .models_installed import shards_of


class FetchFn(Protocol):
    """The shape of downloads.fetch (so a test can pass a fake)."""

    def __call__(
        self,
        url: str,
        dest: Path,
        expected_bytes: int,
        expected_sha256: str,
        progress: Callable[[int, int], None] | None = None,
        stop: threading.Event | None = None,
        free_bytes: Callable[[], int] | None = None,
    ) -> Path: ...


UNREADABLE_RAM_OK = 16 * 1024**3  # what the meaning-search model's check assumes when the machine's memory cannot be read (the file is 37 MB)


class DownloadBusy(Exception):
    """A download is already running or paused, or there is nothing to act on; the message is plain words."""


SWITCH_WORDS = downloads_guard.SWITCH_WORDS  # the one sentence for a pending model change (S4 and S5 share it)


def _free_space(folder: Path) -> int:
    probe = folder
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return shutil.disk_usage(probe).free


class DownloadManager:
    """Runs the chat model, then the summary helper, and reports their state."""

    def __init__(self, models_dir: Path, fetch: FetchFn = downloads.fetch, clock: Callable[[], float] = time.monotonic,
                 free_bytes: Callable[[], int] | None = None, state: FirstRun | None = None, summary_dir: Path | None = None,
                 embedding_dir: Path | None = None,
                 ram_bytes: Callable[[], int | None] = models_fit.ram_bytes) -> None:
        self.models_dir = models_dir
        self.summary_dir = summary_dir or models_dir.parent / "models-summary"
        self.embedding_dir = embedding_dir or models_dir.parent / "models-embedding"
        self._fetch, self._clock, self._ram = fetch, clock, ram_bytes
        self._free = free_bytes or (lambda: _free_space(self.models_dir))
        self._state = state or FirstRun(models_dir.parent)
        self.server_env = self._state.server_env  # the file MODEL_FILE is written to (models_state.py reads the same one)
        self._lock = threading.Lock()
        self.on_embedding_ready: Callable[[], None] | None = None  # server.py: the meaning-search model just finished (checked, named in server.env): the search worker starts now, Settings open or not
        self.switching: Callable[[], bool] = lambda: False  # true while a model switch is pending (server.py): no download starts or links a file then, so none can rewrite server.env mid-switch
        self._thread: threading.Thread | None = None
        self._running = False
        self._current: Item | None = None
        self._items: dict[str, Item] = {}
        self._own_file = ""  # the chat model is a file the person already had (a link in models/), not a download
        self._restore()

    # ---- state on disk -------------------------------------------------------------------------------------------------------------

    def _restore(self) -> None:
        """Pick up where a store that was closed or killed left off: finished items stay done, an interrupted one comes back paused with the bytes it has."""
        saved = self._state.load()
        for role in ROLES:
            part = saved.get(role)
            if not isinstance(part, dict):
                continue
            if part["source"] == "file":
                if (self.models_dir / str(part["file"])).exists():  # a link whose file was deleted ends nowhere: nothing is chosen any more
                    self._own_file = str(part["file"])
                continue
            found = model_catalog.entry(str(part["id"]))
            if found is None or found.role != role or found.files[0].name != part["file"]:
                continue
            item = Item(role, found, self._folder(role), verified={str(v) for v in part["verified"]}, use=part.get("use") is not False)
            was = str(part["state"])
            chat = self._items.get("chat")
            queued_behind_chat = was == "queued" and role == "summary" and chat is not None and chat.state != "done"
            item.state = was if was in TERMINAL or queued_behind_chat else "paused"
            if was == "done" and not item.on_disk():  # a model file deleted by hand: "done" would send first run straight to "starting" a model that cannot start
                item.state, item.message, item.verified = "failed", WORDS["gone"], set()
                sourcelog.write("downloads", "item.gone", role=role, id=found.id)
            elif item.state == "paused":
                item.message = WORDS["restart"]
            elif item.state == "failed":
                item.message = WORDS["incomplete"]
            item.done = item.total if item.state == "done" else item.have()
            self._items[role] = item

    def _folder(self, role: str) -> Path:
        return {"chat": self.models_dir, "summary": self.summary_dir}.get(role, self.embedding_dir)

    def _persist(self) -> None:
        """Save firstrun.json. Caller holds the lock. A failed save is logged, never fatal: the download itself goes on."""
        chat, summary, embedding = self._items.get("chat"), self._items.get("summary"), self._items.get("embedding")
        later = [i for i in (summary, embedding) if i is not None]
        if chat is None and later:  # the summary or meaning-search model fetched alone from Models
            overall = "done" if all(i.state in TERMINAL for i in later) else "downloading"
        elif chat is None or chat.state == "cancelled":
            overall = "choosing"
        elif chat.state == "done" and all(i.state in TERMINAL for i in later):
            overall = "done"
        else:
            overall = "downloading"
        show = overall != "choosing"
        body = {"state": overall, "chat": chat.saved() if show and chat else None, "summary": summary.saved() if show and summary else None,
                **({"embedding": embedding.saved()} if show and embedding else {})}
        try:
            self._state.save(body)
        except OSError:
            sourcelog.write("downloads", "state.failed")

    @staticmethod
    def _whole_embedding(row: model_catalog.CatalogEntry, path: Path) -> bool:
        try:
            return path.is_file() and path.stat().st_size == row.files[0].bytes
        except OSError:
            return False

    def _embedding_ready(self) -> None:
        hook = self.on_embedding_ready
        if hook is None:
            return
        try:
            hook()
        except Exception:  # noqa: BLE001  the download is done whatever the search does next; the status route starts the worker as a fallback
            sourcelog.write("downloads", "embedding.hook.failed")

    def _name_the_file(self, item: Item) -> bool:
        """A finished item is recorded. First-run mode names it in server.env too, where run.sh finds it (if that cannot be written run.sh still finds a chat model by its
        search of models/). A model from the Models screen (`use` False) is only LISTED in models.json: server.env and the running model are not touched, and if it cannot be
        listed it is not installed (False). Called WITHOUT the manager's lock: it waits on file locks, and no file lock may ever wait on the manager's."""
        name = item.entry.files[0].name
        try:
            if not safe_name(name):
                return False
            if item.role == "chat":  # MODEL_FILE, MTP_FILE and MMPROJ_FILE together, and models.json (models_migrate.py): a key the model lacks is removed
                if not models_migrate.record_catalog(self._state.data_dir, item.entry, self._state.server_env, bind=item.use, verified=set(item.verified)):
                    return False  # a file of the model is gone (deleted meanwhile): nothing was recorded
            else:
                self._state.set_server_env(ENV_KEYS[ROLES.index(item.role)], name)
        except (OSError, ValueError):
            sourcelog.write("downloads", "env.failed", role=item.role)
            return False
        return True

    # ---- starting ------------------------------------------------------------------------------------------------------------------

    def start(self, chat_id: str, summary_id: str | None = None, use: bool = True) -> None:
        """Queue the chat model and, if asked, the summary helper (an earlier .part is continued). ValueError for a bad id or a refusal in plain words, DownloadBusy if a queue is
        active or a model change is under way. `use` False (the Models screen, docs/plans/change-model.md 3.1): the model is downloaded and listed but never named in server.env,
        so the model that is running keeps running."""
        chat = model_catalog.entry(chat_id)
        if chat is None:
            raise ValueError("That model is not one of the choices.")
        if chat.role != "chat":
            raise ValueError("That is the summary helper or the meaning-search model, not a chat model.")
        helper = None
        if summary_id:
            helper = model_catalog.entry(summary_id)
            if helper is None:
                raise ValueError("That summary helper is not one of the choices.")
            if helper.role != "summary":
                raise ValueError("That is a chat model, not the summary helper.")
        if summary_id and not use:
            raise ValueError("A model downloaded from Models does not bring the summary helper along. Set the summary model up from its own page.")  # it would write SUMMARY_FILE
        self._refuse_during_switch()
        if not use:
            pinned = downloads_pin.pin_running_model(self._state.data_dir, self.server_env)  # file locks: before the manager's own lock, never inside it
            if pinned == downloads_guard.SWITCH_WORDS:
                raise DownloadBusy(pinned)
            if pinned is not None:
                sourcelog.write("downloads", "start.refused", id=chat_id, use=0)
                raise ValueError(pinned)
        self._record_what_is_there()  # after the pin: the old model's own files are recorded while no new file is beside them yet
        ram = self._ram()  # the memory reading can take seconds: before the lock too
        with self._lock:
            if self._switch_busy():
                raise DownloadBusy(SWITCH_WORDS)
            if self._busy() and not self._same_and_paused(chat_id):
                raise DownloadBusy("A download is already in progress. Pause or cancel it first.")
            first = Item("chat", chat, self._folder("chat"), use=use)
            first.done = first.have()
            problem, shared = downloads_guard.refusal(self._state.data_dir, self.server_env, first, ram, self._free())
            if problem is not None:
                sourcelog.write("downloads", "start.refused", id=chat_id, use=int(use))
                raise ValueError(problem)
            first.verified |= shared
            self._own_file = ""
            self._items = {"chat": first}
            if helper is not None:
                self._items["summary"] = Item("summary", helper, self._folder("summary"), use=use)
            for item in self._items.values():
                item.done = item.have()
            self._persist()
            if not self._running and self._begin(first):  # the answer to this request already says "downloading"
                self._launch(first)

    def _switch_busy(self) -> bool:
        """A model change is pending: S4's in-memory flag, or switch.json on disk (a store that restarted mid-switch has the file only). Reads only, so it is safe under the lock."""
        return self.switching() or downloads_guard.switch_pending(self._state.data_dir)

    def _refuse_during_switch(self) -> None:
        """A model change is pending: nothing here may take a file lock first (the recording below writes models.json and server.env), so this looks BEFORE it, with no lock held."""
        if self._switch_busy():
            raise DownloadBusy(SWITCH_WORDS)

    def _record_what_is_there(self) -> None:
        """Before a download puts a drafter or vision file into models/: an older install's model and the files beside it are recorded first (models_migrate.py), or the old
        search would take the NEW file for the old model's own. Takes file locks, so it runs before the manager's lock. A failure is logged and the download goes on."""
        try:
            models_migrate.migrate(self._state.data_dir, self.server_env)
        except (OSError, ValueError):
            sourcelog.write("downloads", "migrate.failed")

    def start_summary(self, summary_id: str) -> None:
        """Fetch the ONE global summary model on its own (Models > Summary model > Get it; docs/plans/change-model.md 3.3). The chat model's record is kept as it is."""
        helper = model_catalog.entry(summary_id)
        if helper is None or helper.role != "summary":
            raise ValueError("That is not the summary model.")
        self._refuse_during_switch()
        ram = self._ram()  # before any lock: the reading can take seconds
        if ram is not None and ram < model_catalog.SUMMARY_MIN_RAM:
            raise ValueError("The summary model is offered from 16 GB of memory.")  # the same rule as the page that shows the button (models_catalog_routes.py)
        self._record_what_is_there()
        with self._lock:
            if self._switch_busy():
                raise DownloadBusy(SWITCH_WORDS)
            if self._busy():
                raise DownloadBusy("A download is already in progress. Pause or cancel it first.")
            current = model_env.read_keys(self.server_env, ("SUMMARY_FILE",)).get("SUMMARY_FILE")
            if current and (self.summary_dir / current).is_file():
                raise ValueError("The summary model is already set up.")
            item = Item("summary", helper, self._folder("summary"), use=True)
            item.done = item.have()
            problem, _ = downloads_guard.refusal(self._state.data_dir, self.server_env, item, ram, self._free())
            if problem is not None:
                sourcelog.write("downloads", "start.refused", id=summary_id, use=1)
                raise ValueError(problem)
            chat, embedding = self._items.get("chat"), self._items.get("embedding")  # a finished chat model and a finished meaning-search model stay in the record (status and firstrun.json)
            self._items = {
                **({"chat": chat} if chat is not None and chat.state == "done" else {}), "summary": item,
                **({"embedding": embedding} if embedding is not None and embedding.state == "done" else {}),
            }
            self._persist()
            if not self._running and self._begin(item):
                self._launch(item)

    def start_embedding(self, embedding_id: str) -> None:
        """Fetch the meaning-search model on its own, into models-embedding/ (C-445 S5). The chat and summary records that are `done` are kept as they are. It is the same
        fetch, sha256 check and recording as the summary model; nothing here starts the model or turns the search on."""
        row = model_catalog.entry(embedding_id)
        if row is None or row.role != "embedding":
            raise ValueError("That is not the meaning-search model.")
        self._refuse_during_switch()
        ram = self._ram()  # before any lock: the reading can take seconds
        if ram is None:
            ram = UNREADABLE_RAM_OK  # 37 MB: a memory reading that failed must not refuse a download that fits any Mac
        self._record_what_is_there()
        with self._lock:
            if self._switch_busy():
                raise DownloadBusy(SWITCH_WORDS)
            if self._busy():
                raise DownloadBusy("A download is already in progress. Pause or cancel it first.")
            current = model_env.read_keys(self.server_env, ("EMBEDDING_FILE",)).get("EMBEDDING_FILE")
            if current and self._whole_embedding(row, self.embedding_dir / current):
                raise ValueError("The meaning-search model is already set up.")  # a file of the wrong size is not: the person can fetch it again (Settings, Search)
            item = Item("embedding", row, self._folder("embedding"), use=True)
            item.done = item.have()
            problem, _ = downloads_guard.refusal(self._state.data_dir, self.server_env, item, ram, self._free())
            if problem is not None:
                sourcelog.write("downloads", "start.refused", id=embedding_id, use=1)
                raise ValueError(problem)
            kept = {r: i for r, i in self._items.items() if r != "embedding" and i.state == "done"}
            self._items = {**kept, "embedding": item}
            self._persist()
            if not self._running and self._begin(item):
                self._launch(item)

    def running(self) -> bool:
        """True while a file is being fetched or checked (or an item waits for its turn behind one that is). A PAUSED download is not running: it holds only disk space.
        A model switch waits for this to be False."""
        with self._lock:
            states = [i.state for i in self._items.values()]
            return any(s in RUNNING for s in states) or ("queued" in states and "paused" not in states)

    def _busy(self) -> bool:
        """An item still owns the queue. A summary waiting behind a chat model that failed or was cancelled does not: it can never start."""
        chat = self._items.get("chat")
        if chat is not None and chat.state in ("failed", "cancelled"):
            return False
        return any(i.state in HOLDING for i in self._items.values())

    def _same_and_paused(self, chat_id: str) -> bool:
        """Asking again for the model whose download is only paused (after a restart, say) carries on with it instead of being refused."""
        chat = self._items.get("chat")
        return chat is not None and chat.entry.id == chat_id and not any(i.state in ("queued", *RUNNING) for i in self._items.values()) and chat.state == "paused"

    def _launch(self, first: Item | None = None) -> None:
        """Start the worker thread (on `first`, already begun, when given). Caller holds the lock and has seen that none is running."""
        self._running = True
        self._thread = threading.Thread(target=self._work, args=(first,), daemon=True)
        self._thread.start()

    def _next(self) -> Item | None:
        """The next queued item: the chat model first, the summary once the chat model is done, the meaning-search model once those two are done or over."""
        chat, summary = self._items.get("chat"), self._items.get("summary")
        for role in ROLES:
            item = self._items.get(role)
            if item is not None and item.state == "queued":
                if role != "chat" and chat is not None and chat.state != "done":
                    return None
                return None if role == "embedding" and summary is not None and summary.state not in TERMINAL else item
        return None

    def _work(self, first: Item | None) -> None:
        while True:
            with self._lock:
                if first is not None:
                    item, first = first, None
                else:
                    item = self._next()
                    if item is None:
                        self._running, self._current = False, None
                        return
                    if not self._begin(item):
                        continue
                stop = item.stop
            self._run(item, stop)

    def _begin(self, item: Item) -> bool:
        """Mark the item as downloading, unless there is no longer room for it (then it pauses before anything is asked for). Caller holds the lock."""
        item.done = item.have()
        if self._free() < (item.total - item.done) + MARGIN:
            item.state, item.message = "paused", WORDS["low-disk"]
            sourcelog.write("downloads", "item.low-disk", role=item.role, id=item.entry.id, at="start")
            self._persist()
            return False
        item.folder.mkdir(parents=True, exist_ok=True)
        item.base, item.began, item.message, item.state = item.done, self._clock(), "", "downloading"
        item.stop = threading.Event()
        self._current = item
        sourcelog.write("downloads", "item.start", role=item.role, id=item.entry.id, bytes=item.total, files=len(item.entry.files), have=item.done)
        self._persist()
        return True

    def _progress(self, item: Item, stop: threading.Event, done: int, file_total: int, offset: int) -> None:
        with self._lock:
            if stop is not item.stop or stop.is_set():
                return
            item.done = offset + done
            item.state = "checking" if done >= file_total else "downloading"

    def _run(self, item: Item, stop: threading.Event) -> None:
        began = self._clock()
        try:
            offset = 0
            for f in item.files:
                dest = item.folder / f.name
                if not (f.name in item.verified and dest.is_file() and dest.stat().st_size == f.bytes):
                    self._fetch(
                        model_catalog.url(item.entry, f.name), dest, f.bytes, f.sha256,
                        progress=lambda d, t, off=offset: self._progress(item, stop, d, t, off),
                        stop=stop, free_bytes=self._free,
                    )
                    with self._lock:
                        if stop is item.stop and not stop.is_set():
                            item.verified.add(f.name)
                            self._persist()
                offset += f.bytes
            outcome, words = "done", WORDS["done"]
        except LowDisk as error:
            outcome, words = "paused", str(error)
        except Paused:
            return  # pause(), cancel() or skip() already set the state
        except DownloadError as error:
            outcome, words = "failed", str(error)
        except OSError:
            outcome, words = "failed", "The file could not be saved. Check that there is room on this computer."
        except Exception:  # a worker thread must never die silently with the page still showing "downloading"
            outcome, words = "failed", "Something went wrong with the download. Please try again."
        recorded = False
        if outcome == "done":
            with self._lock:
                if stop is not item.stop or stop.is_set():
                    return
                item.state, item.message, item.finalizing, item.done = "checking", WORDS["checking"], True, item.total
            recorded = self._name_the_file(item)  # file locks are taken here, never while holding the manager's lock
            if not recorded and not item.use:
                outcome, words = "failed", "The model was downloaded, but Margin could not add it to its list. Try again."
        with self._lock:
            item.finalizing = False
            if stop is not item.stop or stop.is_set():
                return
            item.state, item.message = outcome, words
            if outcome == "done":
                item.done = item.total
            sourcelog.write("downloads", f"item.{outcome}", role=item.role, id=item.entry.id, seconds=self._clock() - began)
            self._persist()
        if outcome == "done" and recorded and item.role == "embedding":
            self._embedding_ready()  # outside the manager's lock: the hook takes the indexer's own

    # ---- the person's controls -----------------------------------------------------------------------------------------------------

    def _pick(self, role: str | None, states: tuple[str, ...], active_first: bool = True) -> Item | None:
        if role is not None:
            if role not in ROLES:
                raise ValueError("Say whether it is the chat model, the summary helper or the meaning-search model.")
            item = self._items.get(role)
            return item if item is not None and item.state in states else None
        found = [self._items[r] for r in ROLES if r in self._items and self._items[r].state in states]
        running = [i for i in found if i.state in RUNNING]
        return (running or found or [None])[0] if active_first else (found or [None])[0]

    def pause(self, role: str | None = None) -> None:
        """Stop fetching and keep the .part file. Raises DownloadBusy when there is nothing to pause."""
        with self._lock:
            item = self._pick(role, ("downloading", "checking", "queued") if role else ("downloading", "checking"))
            if item is None:
                raise DownloadBusy("There is no download to pause.")
            if item.finalizing:
                raise DownloadBusy("The model is being saved. Try again in a moment.")
            item.stop.set()
            item.state, item.message = "paused", WORDS["paused"]
            sourcelog.write("downloads", "item.paused", role=item.role, id=item.entry.id, why="person")
            self._persist()

    def resume(self, role: str | None = None) -> None:
        """Continue a paused item from the saved parts (a skipped or failed summary can be tried again). Raises DownloadBusy when nothing can resume."""
        with self._lock:
            if self._switch_busy():
                raise DownloadBusy(SWITCH_WORDS)
            item = self._pick(role, ("paused", "skipped", "failed") if role in ("summary", "embedding") else ("paused",), active_first=False)
            if item is None:
                raise DownloadBusy("There is no paused download to continue.")
            item.state, item.message = "queued", ""
            sourcelog.write("downloads", "item.resume", role=item.role, id=item.entry.id)
            self._persist()
            if not self._running and self._next() is item and self._begin(item):
                self._launch(item)
        self._wait_for_the_worker(item)

    def _wait_for_the_worker(self, item: Item) -> None:
        """After resume: a worker that is still winding down on the item that was just paused takes this one up next; give it a moment, so the answer is current."""
        end = time.monotonic() + 2
        while time.monotonic() < end:
            with self._lock:
                winding_down = self._running and self._current is not None and self._current.stop.is_set()
                if item.state != "queued" or not winding_down:
                    return
            time.sleep(0.005)

    def cancel(self, delete_part: bool, role: str | None = None) -> None:
        """Stop for good. With delete_part the saved parts go too. Cancelling the chat model cancels the waiting summary as well."""
        with self._lock:
            item = self._pick(role, HOLDING, active_first=False)
            if item is None:
                raise DownloadBusy("There is no download to cancel.")
            if item.finalizing:
                raise DownloadBusy("The model is being saved. Try again in a moment.")
            gone = [item]
            if item.role == "chat" and "summary" in self._items and self._items["summary"].state in HOLDING:
                gone.append(self._items["summary"])
            running = item is self._current and item.state in RUNNING
            for each in gone:
                each.stop.set()
                each.state, each.message = "cancelled", WORDS["cancelled"]
                sourcelog.write("downloads", "item.cancelled", role=each.role, id=each.entry.id, deleted=delete_part)
            thread = self._thread if running else None
            self._persist()
        if thread is not None:
            thread.join()  # the fetch has stopped touching the part before it is deleted
        if delete_part:
            for each in gone:
                each.remove_files(downloads_guard.keep_names(self._state.data_dir, self.server_env, each))

    def skip(self) -> None:
        """Do without the summary helper for now. Its parts are kept (resume(\"summary\") picks it up later). Raises DownloadBusy if there is none to skip."""
        with self._lock:
            item = self._items.get("summary")
            if item is None or item.state not in HOLDING:
                raise DownloadBusy("There is no summary download to skip.")
            item.stop.set()
            item.state, item.message = "skipped", WORDS["skipped"]
            sourcelog.write("downloads", "item.skipped", role="summary", id=item.entry.id)
            self._persist()

    def use_existing_file(self, source: Path) -> str:
        """The person's own .gguf, linked in models/ (firstrun_state.py). Refused while a download is active. Returns the name."""
        with self._lock:
            if self._switch_busy():
                raise DownloadBusy(SWITCH_WORDS)
            if self._busy():
                raise DownloadBusy("A download is already in progress. Pause or cancel it first.")
            models_migrate.migrate(self._state.data_dir, self._state.server_env)  # an older install's drafter is recorded before MODEL_FILE changes
            name = self._state.use_existing_file(source)
            models_migrate.record_own(self._state.data_dir, shards_of(name, self.models_dir), self._state.server_env)
            self._items, self._own_file = {}, name
            sourcelog.write("downloads", "file.use", name=name)
            return name

    def choose_again(self) -> None:
        """Go back to choosing, for a model that will not start or whose file is gone (docs/plans/change-model.md 3.7). Files already downloaded stay on disk.
        Refused while a download is active. A later `start` of the same model carries on from what is there."""
        with self._lock:
            if self._busy():
                raise DownloadBusy("A download is already in progress. Pause or cancel it first.")
            self._items, self._own_file = {}, ""
            sourcelog.write("downloads", "choose.again")
            self._persist()

    def wait(self, timeout: float | None = None) -> None:
        """Block until the worker thread ends (for tests and shutdown)."""
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def status(self) -> dict[str, object]:
        """The JSON-ready state the page polls: the chat model's fields at the top (as before), the summary helper under `summary`."""
        with self._lock:
            now = self._clock()
            chat, summary = self._items.get("chat"), self._items.get("summary")
            if chat is not None:
                body = chat.status(now)
            elif self._own_file:
                body = {"state": "done", "id": "", "doneBytes": 0, "totalBytes": 0, "bytesPerSecond": 0, "secondsLeft": None, "message": WORDS["done"], "path": str(self.models_dir / self._own_file)}
            else:
                body = {"state": "idle", "id": "", "doneBytes": 0, "totalBytes": 0, "bytesPerSecond": 0, "secondsLeft": None, "message": "", "path": None}
            body["summary"] = summary.status(now) if summary is not None else None
            if "embedding" in self._items:  # the key is absent unless the meaning-search model was asked for, so every older reply stays byte for byte
                body["embedding"] = self._items["embedding"].status(now)
            running = next((i.role for i in self._items.values() if i.state in RUNNING), "")
            body["active"] = running
            return body
