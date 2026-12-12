"""One request to the small model's llama-server that the store can STOP (C-23, plan 3.8).

Before, the store sat in one blocking `urlopen` for up to 600 s and never noticed that the app had gone, so a draft kept running after the person pressed Send and the
send's own summary waited behind it. Now the request is read as a stream by a worker thread while the caller waits in short turns and asks `stop()`. When it says yes
the socket is shut down: llama-server sees the closed connection and stops generating, like `ModelGate.chat` does for the chat model (model_gate.py, `_Call.cancel`).

`stop()` is true when the app hung up, or when the lane's hold was cancelled by a person's own call (small_lane.py). A server that ignores `stream: true` and answers
one JSON body is read as before.
"""

from __future__ import annotations

import errno
import http.client
import json
import socket
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlparse

from . import small_lane

ALREADY_CLOSED = (errno.ENOTCONN, errno.EBADF, errno.EINVAL, errno.ECONNRESET, errno.EPIPE)  # what shutdown() says about a socket that is already finished
TURN_SECONDS = 0.2  # how often the waiting side asks stop()


class CallStopped(Exception):
    """stop() said yes: the request was closed, nothing was kept."""


class CallFailed(Exception):
    """The server could not be reached, or answered something that is not a reply."""


@dataclass(frozen=True)
class Reply:
    content: str
    finish: str
    model: str
    prompt_tokens: int


class _Run:
    def __init__(self) -> None:
        self.sock: socket.socket | None = None
        self.stopped = False
        self.reply: Reply | None = None
        self.error: BaseException | None = None
        self.done = threading.Event()

    def stop(self) -> None:
        self.stopped = True
        sock = self.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)  # the server sees the close and stops; a read blocked in the worker ends
            except OSError as error:
                if error.errno not in ALREADY_CLOSED:  # the call had already ended or been reset: nothing left to close; anything else is a real fault
                    raise


def _read(run: _Run, url: str, payload: bytes, timeout: float) -> None:
    parsed = urlparse(url)
    conn = http.client.HTTPConnection(parsed.hostname or "127.0.0.1", parsed.port or 80, timeout=timeout)
    try:
        conn.request("POST", f"{parsed.path.rstrip('/')}/v1/chat/completions", payload, {"content-type": "application/json"})
        run.sock = conn.sock
        if run.stopped:
            run.stop()
            return
        response = conn.getresponse()
        if response.status != 200:
            raise CallFailed(f"HTTP {response.status}")
        if "text/event-stream" not in (response.getheader("content-type") or ""):  # a server that ignored stream:true answers one JSON body
            data = json.loads(response.read())
            choice = data["choices"][0]
            run.reply = Reply((choice["message"].get("content") or ""), str(choice.get("finish_reason") or ""), str(data.get("model", "summary")),
                              int((data.get("usage") or {}).get("prompt_tokens", 0)))
            return
        content: list[str] = []
        finish, model, tokens = "", "summary", 0
        while line := response.readline():
            text = line.decode("utf-8", "replace").strip()
            if not text.startswith("data:") or text[5:].strip() == "[DONE]":
                continue
            chunk = json.loads(text[5:])
            model = str(chunk.get("model", model))
            tokens = int((chunk.get("usage") or {}).get("prompt_tokens", tokens))
            for choice in chunk.get("choices") or []:
                content.append((choice.get("delta") or {}).get("content") or "")
                finish = str(choice.get("finish_reason") or finish)
        if not finish:
            raise CallFailed("the reply stopped before its end")
        run.reply = Reply("".join(content), finish, model, tokens)
    except (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
        run.error = error
    except CallFailed as error:
        run.error = error
    finally:
        conn.close()
        run.done.set()


def post_chat(url: str, body: dict, timeout: float, stop: Callable[[], bool] | None = None) -> Reply:
    """POST the chat request and return the assembled answer. Raises CallStopped when `stop()` (or the lane's hold) said stop, CallFailed for anything else."""
    run = _Run()
    held = small_lane.current.get()
    payload = json.dumps({**body, "stream": True, "stream_options": {"include_usage": True}}).encode()
    threading.Thread(target=_read, args=(run, url, payload, timeout), daemon=True).start()
    end = time.monotonic() + timeout
    while not run.done.wait(TURN_SECONDS):
        if (stop is not None and stop()) or (held is not None and held.cancel.is_set()):
            run.stop()
            raise CallStopped()
        if time.monotonic() > end:
            run.stop()
            raise CallFailed(f"no answer within {timeout:.0f} s")
    if run.reply is not None:
        return run.reply
    if run.stopped:
        raise CallStopped()
    raise CallFailed(str(run.error))
