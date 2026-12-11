"""Compaction for the agent: summarize older steps when the context fills up."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from collections.abc import Callable

WINDOW = 32_768  # the model's context window in tokens (--window)
THRESHOLD = 0.7  # the share of the window where compaction starts, as in the app (default; configurable per Compactor)
MIN_TO_SUMMARIZE = 2000
SYSTEM_COUNT = 1  # the leading system messages stay as they are
SUMMARY_NOTE = (
    "[Summary of the earlier part of this task. The context was filling up, so those steps were replaced by this summary in this request. "
    "Their exact text is not in this request: trust what it says, and run a tool again if you need a detail it does not give.]"
)
SUMMARY_PROMPT = (
    "Summarize the first part of a task that is still in progress, so that the work can continue from your summary alone. Write plain prose addressed to the "
    "assistant that will carry on. State only what the messages show. Include: (1) what was asked; (2) what has been done so far, step by step, with each "
    "result; (3) every file path, command, name and number that matters, exactly as they appeared; (4) problems that came up and how they were solved; "
    "(5) what still remains to be done. If an earlier summary is included, keep everything it says that still matters."
)


class AgentError(Exception):
    pass


def post(url: str, body: dict[str, object], headers: dict[str, str] | None = None, timeout: int = 900) -> dict[str, object]:
    """Send a JSON body to a URL and return the JSON response."""
    request = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data = json.load(response)
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise AgentError(f"the model server did not answer ({error})") from error
    if not isinstance(data, dict):
        raise AgentError("the model server sent something that is not an object")
    return data


def tokens(messages: list[dict[str, object]]) -> int:
    """Estimate the token count of a message list."""
    return len(json.dumps(messages)) // 4


def choose_cut(messages: list[dict[str, object]], start: int, window: int) -> int | None:
    """Where to cut, as the app's mid-run compaction does: keep the newest steps within min(8000, 20% of the window) tokens, cut only between
    steps, never start the kept part with a tool result, and only when what is replaced is worth a summary (2000 tokens). None: nothing to cut."""
    budget = min(8000, window // 5)
    cut = len(messages)
    while cut > start and tokens(messages[cut - 1:]) <= budget:
        cut -= 1
    newest = len(messages) - 1
    while newest > start and messages[newest].get("role") == "tool":
        newest -= 1
    cut = min(cut, newest)
    while cut > start and messages[cut].get("role") == "tool":
        cut -= 1
    return cut if cut > start and tokens(messages[start:cut]) >= MIN_TO_SUMMARIZE else None


class Compactor:
    """Margin's mid-run compaction: past the threshold of the window the older steps are replaced by a summary the small model writes,
    and that summary is put in on every later call. The messages themselves are never changed, so the transcript keeps everything."""

    def __init__(
        self,
        model: str,
        window: int,
        on_summary: Callable[[list[dict[str, object]], str], None] | None = None,
        threshold: float = THRESHOLD,
        summary_url: str | None = None,
    ) -> None:
        self.model, self.window = model, window
        self.on_summary = on_summary
        self.threshold = threshold
        self.summary_url = summary_url
        self.upto = 0  # messages[2:upto] are stood for by the summary (0 = nothing summarized yet)
        self.summary = ""

    def view(self, messages: list[dict[str, object]]) -> list[dict[str, object]]:
        """Return the messages with the summary in place of the older steps."""
        if not self.upto:
            return messages
        note: dict[str, object] = {"role": "user", "content": f"{SUMMARY_NOTE}\n\n{self.summary}"}
        return [*messages[:SYSTEM_COUNT], note, *messages[self.upto:]]

    def prepare(self, messages: list[dict[str, object]]) -> list[dict[str, object]]:
        """Prepare the messages for the next call, compacting if needed."""
        shown = self.view(messages)
        if tokens(shown) < self.window * self.threshold:
            return shown
        cut = choose_cut(messages, max(self.upto, SYSTEM_COUNT), self.window)
        if cut is None:
            return shown
        older = [m for m in messages[SYSTEM_COUNT:cut]] if not self.upto else [*self.view(messages)[SYSTEM_COUNT:SYSTEM_COUNT + 1], *messages[self.upto:cut]]

        text = self._summarize(older)
        if not text:
            return shown  # a failed summary never fails the call
        replaced = messages[max(self.upto, SYSTEM_COUNT):cut]
        self.upto, self.summary = cut, text
        if self.on_summary is not None:
            self.on_summary(replaced, text)
        return self.view(messages)

    def _summarize(self, older: list[dict[str, object]]) -> str:
        """Write the summary using the small model (summary_url) if available, otherwise the main model."""
        if self.summary_url:
            try:
                from .summarize import summarize
                result = summarize(self.summary_url, older, SUMMARY_PROMPT)
                return result.text.strip()
            except Exception:
                pass  # a failed summary never fails the call; fall through to the main model
        try:
            reply = post(self.model + "/v1/chat/completions", {"messages": [*older, {"role": "user", "content": SUMMARY_PROMPT}], "temperature": 0.2, "max_tokens": 1500, "stream": False, "chat_template_kwargs": {"enable_thinking": False}})
            choices = reply.get("choices")
            message = choices[0].get("message") if isinstance(choices, list) and choices and isinstance(choices[0], dict) else None
            return str(message.get("content") or "").strip() if isinstance(message, dict) else ""
        except AgentError:
            return ""