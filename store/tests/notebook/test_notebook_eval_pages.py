"""The notebook eval (tests/evals/notebook_eval.py) reads the notebook's page files itself, for its v1 baseline. It is not run by pytest, so a change to
the Notebook API went unnoticed (C-453). This runs its page listing and its v1 search on a tiny real Notebook, so such a change fails a test."""

from __future__ import annotations

from notebook_eval import page_files, v1_search  # tests/evals is on pythonpath

from chatstore.chatdirs import ChatDirs
from chatstore.notebook import Notebook


def _notebook(tmp_path) -> Notebook:
    notebook = Notebook(ChatDirs.at(tmp_path))
    messages = []
    for turn, line in enumerate(["The dog is called Biscuit.", "Remind me about the budget.", "The launch is on 14 March."]):
        messages.append({"id": f"u{turn}", "role": "user", "content": line, "timestamp": 1_700_000_000_000 + turn * 60_000})
        messages.append({"id": f"a{turn}", "role": "assistant", "content": "Noted.", "timestamp": 1_700_000_030_000 + turn * 60_000})
    notebook.sync("eval", messages)
    return notebook


def test_page_files_lists_the_pages_in_the_chat_notebook_folder(tmp_path) -> None:
    notebook = _notebook(tmp_path)
    pages = page_files(notebook, "eval")
    assert pages
    assert all(p.parent == notebook.dirs.notebook("eval") / "pages" for p in pages)
    assert [p.stem for p in pages] == sorted(p.stem for p in pages)


def test_v1_search_finds_the_page_with_every_word(tmp_path) -> None:
    notebook = _notebook(tmp_path)
    found = v1_search(notebook, "eval", "dog Biscuit")
    assert len(found) == 1
    assert "Biscuit" in (notebook.dirs.notebook("eval") / "pages" / f"{found[0]:04d}.md").read_text(encoding="utf-8")
