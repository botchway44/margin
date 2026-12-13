"""The summary tree of one chat (docs/plans/memory-v2.md section 5): one node per compaction, groups when there are many, one manifest.

    chats/<chat>/episodes/node-03.json   the data of compaction 3: title, covers, facts (each with its quote), counts   (the source of truth)
    chats/<chat>/episodes/node-03.md     the page the model reads with read_file (tree_render.py)                          (derived)
    chats/<chat>/episodes/group-01.json/.md   leaves 1 to 8 together, written out in full so a group never sends you to a leaf (derived)
    chats/<chat>/episodes/tree.json      every id, title, parent and time, and the manifest text                            (derived)

The tree has depth 2: root (the summary the chat already holds), group, leaf. A group exists only to keep the manifest short: when the
chat has more than MANIFEST_MAX_LINES leaves, complete runs of GROUP_SIZE of the OLDEST leaves become a group, and the newest
GROUP_KEEP_LEAVES stay leaves. Group ids are stable: g1 is always the first GROUP_SIZE leaves.

Everything but node-NN.json and the episode files can be deleted and made again (`rebuild`). `ensure` is the one routine that keeps the folder
whole: it makes a node for every episode that has none (an episode saved before the tree existed, or a node file that was deleted), makes a
page again where one is missing, sets the groups and writes tree.json LAST, so a crash half way leaves nothing that looks finished and
the next call finishes it. It never writes an episode file, so what the STORE wrote stays byte for byte as it was. (The model's file tools are refused writes under `episodes/` by jobguard.py; a shell command is not fenced, so a node file is still checked before it is used: `_usable`.)

A node is made by code first (tree_nodes.code_node) and never waits for a model. `upgrade` adds what the writer made, with every quote checked.
"""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path

from . import sourcelog
from .chatdirs import ChatDirs, check_id
from .ledger import entries_of
from .limits import GROUP_KEEP_LEAVES, GROUP_SIZE, MANIFEST_MAX_LINES, NODE_COVERS_CHARS, NODE_MODEL_TRIES, NODE_TITLE_CHARS
from .node_writer import NodeWriter
from .safefile import write_private
from .small_lane import LaneBusy
from .summarize import SummaryCancelled
from .tree_nodes import PROMPT, code_node, model_input, read_transcript, with_model
from .tree_render import manifest_text, render_group, render_node

NODE_ID = re.compile(r"[ng]\d{1,4}")
MAX_NODE_FILE_BYTES = 200_000  # a node is about 10 KB; a file far bigger is not one
_locks: dict[str, threading.Lock] = {}
_guard = threading.Lock()


class NotFound(LookupError):
    pass


def _lock(folder: Path) -> threading.Lock:
    with _guard:
        return _locks.setdefault(str(folder), threading.Lock())


def _put(path: Path, text: str) -> bool:
    """Write the file unless it already holds exactly this text (so a repeated `ensure` changes nothing). True when it wrote."""
    try:
        if path.is_file() and not path.is_symlink() and path.read_text(encoding="utf-8") == text:
            return False
    except (OSError, UnicodeDecodeError):
        pass
    write_private(path, text.encode("utf-8"))
    return True


def _json(data: object) -> str:
    return json.dumps(data, indent=1, ensure_ascii=False) + "\n"


def episode_numbers(folder: Path) -> list[int]:
    found = [int(m.group(1)) for p in folder.glob("episode-*.transcript.md") if (m := re.fullmatch(r"episode-(\d{2,4})\.transcript\.md", p.name))] if folder.is_dir() else []
    return sorted(found)


def _usable(data: object, index: int) -> bool:
    """A node file is in the chat's folder, where the model's file tools can write: nothing in it is trusted until its shape is checked."""
    if not isinstance(data, dict) or data.get("episode") != index or data.get("id") != f"n{index}":
        return False
    if data.get("parent") is not None and not (isinstance(data["parent"], str) and NODE_ID.fullmatch(data["parent"])):
        return False
    texts = all(isinstance(data.get(k), str) for k in ("title", "covers", "transcript", "summary", "ledger", "writer"))
    texts = texts and len(data["title"]) <= NODE_TITLE_CHARS + 1 and len(data["covers"]) <= NODE_COVERS_CHARS + 1 and len(data["writer"]) <= 40
    numbers = all(isinstance(data.get(k), int) and not isinstance(data.get(k), bool) for k in ("from", "to", "messages", "decisions", "actions", "tries"))
    facts = isinstance(data.get("facts"), list) and all(isinstance(f, dict) and all(isinstance(f.get(k), str) for k in ("kind", "text", "quote", "src")) for f in data["facts"])
    answers = isinstance(data.get("answers"), list) and all(isinstance(a, str) for a in data["answers"])
    return texts and numbers and facts and answers and data["transcript"] == f"episode-{index:02d}.transcript.md" and data["ledger"] in ("", f"ledger-{index:02d}.md")


def load_node(folder: Path, index: int) -> dict | None:
    """The node file of compaction `index`, or None when it is missing, too big, damaged or not a usable record (then it is made again from
    the episode)."""
    path = folder / ChatDirs.node_name(index, "json")
    if not path.is_file() or path.is_symlink() or path.stat().st_size > MAX_NODE_FILE_BYTES:
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if _usable(data, index) else None


def _store(folder: Path, node: dict) -> None:
    index = node["episode"]
    _put(folder / ChatDirs.node_name(index, "json"), _json(node))  # the data first: a page without it could not be made again
    _put(folder / ChatDirs.node_name(index, "md"), render_node(node, entries_of(folder, index), node["transcript"], f"ledger-{index:02d}.md"))


def item_of(node: dict) -> dict:
    """The tree.json entry of one usable node (the Memory page shows a part without rebuilding the tree)."""
    return _item(node)


def _group_item(number: int, children: list[dict]) -> dict:
    first, last = children[0], children[-1]
    title = first["title"] if first["title"] == last["title"] else f"{first['title']} ... {last['title']}"
    return {"id": f"g{number}", "kind": "group", "children": [c["id"] for c in children], "from": min((c["from"] for c in children if c["from"]), default=0),
            "to": max((c["to"] for c in children), default=0), "title": title[:60], "decisions": sum(c.get("decisions", 0) for c in children),
            "actions": sum(c.get("actions", 0) for c in children), "file": ChatDirs.group_name(number)}


def _item(node: dict) -> dict:
    return {"id": node["id"], "kind": "leaf", "episode": node["episode"], "parent": node.get("parent"), "title": node["title"], "from": node["from"], "to": node["to"],
            "decisions": node.get("decisions", 0), "actions": node.get("actions", 0), "file": ChatDirs.node_name(node["episode"])}


def ensure(dirs: ChatDirs, conv: str) -> dict:
    """Make the folder whole (see the module text) and return the tree: {v, nodes, groups, manifest}."""
    check_id(conv)
    folder = dirs.episodes(conv)
    with _lock(folder):
        nodes: list[dict] = []
        for index in episode_numbers(folder):
            node = load_node(folder, index)
            if node is None:
                node = code_node(dirs, conv, index)
                if node is None:
                    continue
                _store(folder, node)
                sourcelog.write("memory-tree", "node.backfilled", conv=conv, episode=index, facts=len(node["facts"]))
            elif not (folder / ChatDirs.node_name(index)).is_file():
                _store(folder, node)  # the page was deleted: made again from the data
            nodes.append(node)
        return _tree(dirs, folder, conv, nodes)


def _tree(dirs: ChatDirs, folder: Path, conv: str, nodes: list[dict]) -> dict:
    grouped = (len(nodes) - GROUP_KEEP_LEAVES) // GROUP_SIZE if len(nodes) > MANIFEST_MAX_LINES else 0
    groups: list[dict] = []
    for number in range(1, grouped + 1):
        children = nodes[(number - 1) * GROUP_SIZE: number * GROUP_SIZE]
        group = _group_item(number, children)
        groups.append(group)
        _put(folder / ChatDirs.group_name(number, "json"), _json(group))
        _put(folder / ChatDirs.group_name(number), render_group(group, children))
        for child in children:
            if child.get("parent") != group["id"]:
                child["parent"] = group["id"]
                _store(folder, child)
    for child in nodes[grouped * GROUP_SIZE:]:
        if child.get("parent") is not None:
            child["parent"] = None
            _store(folder, child)
    top = [*groups, *(_item(n) for n in nodes[grouped * GROUP_SIZE:])]
    tree = {"v": 1, "nodes": [_item(n) for n in nodes], "groups": groups, "manifest": manifest_text(top)}
    _put(dirs.tree_file(conv), _json(tree))  # LAST: the tree is finished only when everything it lists is on disk
    return tree


def record_episode(dirs: ChatDirs, conv: str, index: int, messages: list[dict], summary: str) -> dict:
    """Called right after `save_episode`: the node of this compaction (made by code at once; a model pass may improve it later), then the
    whole tree. Returns {manifest, pending}: the manifest text to keep on the compaction node, and whether a model pass is still to run."""
    check_id(conv)
    folder = dirs.episodes(conv)
    node = code_node(dirs, conv, index, messages, summary)
    if node is not None:
        with _lock(folder):
            _store(folder, node)  # a compaction saved again replaces its node: the new transcript is the truth
        sourcelog.write("memory-tree", "node.built", conv=conv, episode=index, facts=len(node["facts"]), actions=node["actions"], writer="code")
    tree = ensure(dirs, conv)
    return {"manifest": tree["manifest"], "pending": bool(pending(dirs, conv))}


def read_tree(dirs: ChatDirs, conv: str) -> dict:
    return ensure(dirs, conv)


def read_page(dirs: ChatDirs, conv: str, ident: str) -> str:
    """The text of one page (`n3` or `g1`), the same file the model reads."""
    if not NODE_ID.fullmatch(ident):
        raise NotFound("no such note")
    ensure(dirs, conv)
    number = int(ident[1:])
    path = dirs.node_file(conv, number) if ident[0] == "n" else dirs.group_file(conv, number)
    if not path.is_file() or path.is_symlink():
        raise NotFound("no such note")
    return path.read_text(encoding="utf-8")


def rebuild(dirs: ChatDirs, conv: str) -> dict:
    """Throw away everything derived (pages, groups, tree.json) and make it again from the node files and the episodes."""
    folder = dirs.episodes(conv)
    with _lock(folder):
        for pattern in ("node-*.md", "group-*.md", "group-*.json", "tree.json"):
            for path in folder.glob(pattern):
                path.unlink()
    return ensure(dirs, conv)


def pending(dirs: ChatDirs, conv: str) -> list[int]:
    """The compactions whose node is still only code-made and whose model pass has tries left."""
    folder = dirs.episodes(conv)
    return [i for i in episode_numbers(folder) if (n := load_node(folder, i)) is not None and n["writer"] == "code" and n.get("tries", 0) < NODE_MODEL_TRIES]


def upgrade(dirs: ChatDirs, conv: str, index: int, writer: NodeWriter) -> bool:
    """Run the writer on one node and keep what it wrote after every quote is checked. True when the node was improved. A failed or
    unusable reply leaves the code-made node as it is and counts a try; a node a newer save replaced meanwhile is left alone."""
    folder = dirs.episodes(conv)
    node = load_node(folder, index)
    transcript = read_transcript(folder, index)
    if node is None or transcript is None or node["writer"] != "code":
        return False
    improved: dict | None = None
    reason = ""
    drops: dict[str, int] = {}
    seen: dict[str, int] = {}
    try:
        reply = writer.write(model_input(transcript, entries_of(folder, index), writer.input_chars), PROMPT)
        improved = with_model(node, reply, transcript, writer.name, drops, seen)
        reason = "" if improved else "the reply was not usable JSON"
    except (LaneBusy, SummaryCancelled):  # the small model was taken by another job, or a person's own call took it: not this node's fault, no try is spent
        return False
    except Exception as error:  # the writer can fail in many ways (server down, provider error, timeout); the node stays code-made
        reason = type(error).__name__
    with _lock(folder):
        current = load_node(folder, index)
        if current is None or current["writer"] != "code" or read_transcript(folder, index) != transcript:
            return False
        if improved is None:
            current["tries"] = current.get("tries", 0) + 1
            _store(folder, current)
            sourcelog.write("memory-tree", "node.model_failed", conv=conv, episode=index, tries=current["tries"], reason=reason)
        else:
            improved["parent"] = current.get("parent")
            _store(folder, improved)
            sourcelog.write("memory-tree", "node.upgraded", conv=conv, episode=index, writer=writer.name, facts=len(improved["facts"]), proposed=seen.get("proposed", 0),
                           dropped=sum(drops.values()), fuzzy_would_keep=seen.get("fuzzy_would_keep", 0),
                           **{key: drops.get(key, 0) for key in ("quote_not_found", "number", "support", "negation", "two_parts", "too_short")})
    if improved is not None:
        ensure(dirs, conv)  # the titles changed, so the manifest does
    return improved is not None
