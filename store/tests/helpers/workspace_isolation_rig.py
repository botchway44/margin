"""The served-store rig moved out of test_workspace_isolation.py."""

import json
import threading
import urllib.error
import urllib.request

from memeval import arm_w

from chatstore.prefs import Prefs
from chatstore.server import make_server


class Served:
    def __init__(self, world: arm_w.WorldW) -> None:
        self.world = world
        data = world.dirs.root
        self.server = make_server(
            world.store,
            chat_dirs=world.dirs,
            notes_dir=data / "workspaces",
            prefs=Prefs(data / "prefs.json"),
            workspace_file=data / "workspace.json",
            data_root=data,
            home=world.home,
            tree_background=False,
            allowed_origins={"http://app.local"},
        )
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def get(self, path: str) -> dict:
        with urllib.request.urlopen(self.base + path) as response:
            return json.load(response)

    def token(self) -> str:
        """The page token, asked for the way the app's page asks."""
        req = urllib.request.Request(
            self.base + "/api/ui-token",
            headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"},
        )
        with urllib.request.urlopen(req) as response:
            return json.load(response)["token"]

    def request_for(self, conv: str) -> str:
        """The notes text and the folder text of `conv`, joined as the page joins them: the part of the request that comes from the store."""
        body = self.get(f"/api/memory?conv={conv}")
        return "\n\n".join(part for part in (body["text"], body["folderText"]) if part)
