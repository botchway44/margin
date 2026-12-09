"""A throwaway chat store for merge.mjs: new code, a fake `claude`, two saved episodes and a merge covering them.
Prints `READY <port>` and serves until killed. Never touches the real store."""
import json, stat, sys, tempfile, threading
from pathlib import Path
from chatstore.chatdirs import ChatDirs
from chatstore.consolidate import Consolidator
from chatstore.db import Store
from chatstore.episodes import save_episode
from chatstore.server import make_server

conv = sys.argv[1]
root = Path(tempfile.mkdtemp(prefix="merge-store-"))
dirs = ChatDirs.at(root)
for i in (1, 2):
    save_episode(dirs, conv, i, [{"role": "user", "content": f"original words {i}"}], f"summary of episode {i}", "merge test")
(dirs.episodes(conv) / "consolidated.md").write_text("<!-- covers: 2 -->\nMERGED-NOTES-XYZ: the clean merge of episodes 1 and 2.\n")
(root / "claude-run").mkdir()
fake = root / "fake-claude"
fake.write_text("#!/bin/bash\ncat > " + str(root / "claude.stdin") + "\necho '" + json.dumps({"result": "MERGED-NOTES-THREE", "is_error": False}) + "'\n")
fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
server = make_server(Store(":memory:"), chat_dirs=dirs, consolidator=Consolidator(dirs, [str(fake)]))
print(f"READY {server.server_port} {root}", flush=True)  # the data folder: chats/<conv>/episodes is inside it
server.serve_forever()
