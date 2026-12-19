"""The replies the word search gives today, from one fixed set of chats (C-445 S3: OFF must leave every reply byte for byte as it was).

`python golden_replies.py <out.json>` writes them; the golden file in fixtures/ was written by the code BEFORE slice S3 (the branch's parent commit), and
`test_index_lifecycle.py` compares the current code's replies to it, with hybrid search off and with it on and fully indexed (the function-level replies; test_wire_off.py compares the HTTP routes with fixtures/golden_http_off.json).
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import Notebook


def msg(i: str, conv: str, role: str, text: str, ts: int) -> dict:
    return {"id": i, "convId": conv, "role": role, "type": "text", "content": text, "timestamp": ts, "parent": None}


TURNS = {
    "c1": [("user", "plan a trip to Accra by train"), ("assistant", "The train to Accra leaves at nine."), ("user", "what about the hotel booking"), ("assistant", "Book the hotel near the station.")],
    "c2": [("user", "recipe for jollof rice"), ("assistant", "Fry the onions, add tomato paste and rice.")],
}


def replies(base: Path) -> dict[str, object]:
    store = Store(str(base / "chats.db"))
    for conv, turns in TURNS.items():
        store.put("messages", [msg(f"{conv}-{n}", conv, role, text, 1000 + n) for n, (role, text) in enumerate(turns)])
        store.put("conversations", [{"id": conv, "name": f"chat about {conv}", "lastModified": 1}])
    store.put("messages", [msg("tool-1", "c1", "tool", "tool output about Accra", 2000)])
    notebook = Notebook(ChatDirs.at(base / "data"))
    for conv, turns in TURNS.items():
        notebook.sync(conv, [{"id": f"{conv}-{n}", "role": role, "content": text, "timestamp": 1000 + n} for n, (role, text) in enumerate(turns)])
    out: dict[str, object] = {}
    for q in ("train Accra", "hotel", "rice", "nothing matches this", "tomato OR onions"):
        out[f"messages:{q}"] = store.search_messages(q)
        out[f"messages-limit1:{q}"] = store.search_messages(q, limit=1)
        out[f"chats:{q}"] = store.search_chats(q)
        out[f"notebook:c1:{q}"] = notebook.search("c1", q)
        out[f"notebook:c2:{q}"] = notebook.search("c2", q)
    return json.loads(json.dumps(out))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        Path(sys.argv[1]).write_text(json.dumps(replies(Path(tmp)), indent=1, sort_keys=True) + "\n")
