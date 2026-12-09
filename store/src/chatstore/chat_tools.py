"""Margin's OWN tools in the chat window, declared public: what they bring back is not from a linked account or an outside
server, so the notebook may keep it. That includes the built-in file and shell tools (owner, 2026-12-09: "yes make them public"):
the person chose the folder they work in, and the actions ledger, episodes and notebook need their arguments and outputs.
Every other tool the chat shows (a server the person added, `search_chats` which returns other chats, `read_media`, a linked
account, the signed-in browser) is private by default, because nothing declared otherwise (see privacy.py). Add a name here only
for a tool Margin itself owns."""

from __future__ import annotations

PUBLIC_CHAT_TOOLS = frozenset({
    "get_datetime", "run_javascript", "web_fetch", "web_search",
    "notebook_index", "notebook_search", "notebook_read", "notebook_resume",
    # the built-in file and shell tools (llama-server): arguments and output are kept like any public tool
    "read_file", "write_file", "edit_file", "file_glob_search", "grep_search", "exec_shell_command", "background_task", "get_info",
})
