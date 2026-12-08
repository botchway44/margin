"""Margin's OWN tools in the chat window, declared public: what they bring back is not from a linked account or an outside
server, so the notebook may keep it. Every other tool the chat shows (files on disk, the shell, a server the person added) is
private by default, because nothing declared otherwise (see privacy.py). Add a name here only for a tool Margin itself owns."""

from __future__ import annotations

PUBLIC_CHAT_TOOLS = frozenset({
    "get_datetime", "run_javascript", "web_fetch", "web_search",
    "notebook_index", "notebook_search", "notebook_read", "notebook_resume",
})
