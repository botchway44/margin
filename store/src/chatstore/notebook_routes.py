"""The notebook routes, each returning (status, body): GET /api/notebook?conv=&what=index|page|search|resume (`read`), POST /api/notebook/sync {conv, messages} (`sync`), POST /api/notebook/summarize {conv} (`summarize_pages`) and POST /api/notebook/rebuild {conv} (`rebuild`: a chat's log is rebuilt from its current path in chats.db when it is short, notebook_restore.py). server.py checks the content type and that the notebook is on, then hands the request over."""

from __future__ import annotations

import contextlib
import json
from collections.abc import Callable
from urllib.parse import parse_qs

from .chatdirs import ChatDirs
from .db import Store
from .episodes import search_episodes
from .hybrid_routes import HybridRoutes
from .notebook import SUMMARY_WORDS, Notebook, NotebookError
from .notebook_restore import restore, synced
from .ondemand import OnDemandServer
from .schedule import Scheduler
from .small_lane import SmallLane
from .summarize import summarize


def conv_of(body: object) -> str | None:
    """The chat id of a request body, or None when the body has no text id (the route answers 400 with `NO_CHAT`)."""
    conv = body.get("conv") if isinstance(body, dict) else None
    return conv if isinstance(conv, str) and conv else None


NO_CHAT = {"error": "Say which chat: the request has no chat id."}


def rebuild(notebook: Notebook, store: Store, raw: bytes) -> tuple[int, dict]:
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "The request was not readable."}
    conv = conv_of(body)
    if conv is None:
        return 400, NO_CHAT
    try:
        return 200, restore(notebook, store, conv)
    except NotebookError as error:
        return 400, {"error": str(error)}


def read(notebook: Notebook, store: Store, chat_dirs: ChatDirs | None, scheduler: Scheduler | None, query: str, hybrid: HybridRoutes | None = None) -> tuple[int, dict]:
    """GET /api/notebook?conv=&what=index|page|search|resume."""
    q = parse_qs(query)
    conv, what = q.get("conv", [""])[0], q.get("what", ["index"])[0]
    try:
        restore(notebook, store, conv)  # a log that was lost or is short is rebuilt from chats.db before it is read (notebook_restore.py)
        if what == "index":
            return 200, {"index": notebook.index(conv)}
        if what == "page":
            return 200, {"page": notebook.page(conv, q.get("page", [""])[0])}
        if what == "search":
            words = q.get("q", [""])[0]
            found = notebook.search(conv, words)
            if hybrid is not None:
                found = hybrid.notebook(conv, words, found)  # the word list fused with the meaning list when hybrid search is on; `found` itself otherwise (hybrid_routes.py)
            # the compaction transcripts of this chat, in the same answer, so one call covers both
            return 200, {"found": found, "episodes": search_episodes(chat_dirs, conv, words, known=store.knows) if chat_dirs is not None else []}
        if what == "resume":
            open_tasks = scheduler.tasks.list() if scheduler is not None and scheduler.tasks is not None else []
            return 200, {"resume": notebook.resume(conv, open_tasks)}
        return 400, {"error": "what is index, page, search or resume"}
    except NotebookError as error:
        return 400, {"error": str(error)}


def _small_model(summary_server: OnDemandServer | None, summary_url: str | None, lane: SmallLane | None) -> Callable[[str], str]:
    """The writer of a page summary: the small model, on demand when it is a server of ours, else at its url."""

    def write(text: str) -> str:
        messages = [{"role": "user", "content": text}]
        prompt = f"Summarize this notebook page in at most {SUMMARY_WORDS} words: what was asked, what was decided or found, any names, numbers or codes. Plain text only."
        with lane.background() if lane is not None else contextlib.nullcontext():  # one background turn on the small model (small_lane.py): busy raises LaneBusy at once
            if summary_server is not None:
                with summary_server.use() as url:
                    return summarize(url, messages, prompt, max_tokens=300, timeout=120).text
            return summarize(summary_url, messages, prompt, max_tokens=300, timeout=120).text

    return write


def summarize_pages(
    notebook: Notebook,
    read_body: Callable[[], bytes],
    model_idle: Callable[[], bool] | None,
    notebook_summarizer: Callable[[str], str] | None,
    summary_server: OnDemandServer | None,
    summary_url: str | None,
    lane: SmallLane | None = None,
) -> tuple[int, dict]:
    """POST /api/notebook/summarize {conv}: up to 3 pages get a summary from the small model, only while the chat model is idle."""
    try:
        body = json.loads(read_body() or b"{}")  # read inside the try: a Content-Length that is not a number is a 400, as it was in server.py
        conv = body.get("conv")
        notebook.index(conv)  # checks the id
        if model_idle is None or not model_idle():
            return 200, {"summarized": 0, "pending": None, "failed": False, "skipped": "the chat model is busy or not reachable"}
        if notebook_summarizer is not None:
            write = notebook_summarizer
        elif summary_server is None and summary_url is None:
            return 200, {"summarized": 0, "pending": None, "failed": False, "skipped": "no summary model is set up"}
        else:
            write = _small_model(summary_server, summary_url, lane)
        return 200, notebook.summarize_pending(conv, write, 3)
    except (NotebookError, ValueError, AttributeError) as error:
        return 400, {"error": str(error)}


def sync(notebook: Notebook, store: Store, read_body: Callable[[], bytes]) -> tuple[int, dict]:
    """POST /api/notebook/sync {conv, messages}."""
    try:
        body = json.loads(read_body() or b"{}")  # read inside the try, as in summarize_pages
        conv = conv_of(body)
        if conv is None:
            return 400, NO_CHAT
        answer = synced(notebook, conv, body.get("messages"))
        restore(notebook, store, conv)  # the page sends only the latest 200: the older messages come from chats.db when the log is short
        return 200, answer
    except (NotebookError, ValueError, AttributeError) as error:
        return 400, {"error": str(error)}
