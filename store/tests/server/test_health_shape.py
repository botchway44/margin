"""CONTRACT: GET /health has exactly the shape margin-cli relies on to tell a Margin store from any other local service.

The consumer is ui/apps/margin-cli/src/store-http.ts `prove`: it sends the page token to an address only after /health answered
{"ok": true, "build": <non-empty string>, "started": "YYYY-MM-DDTHH:MM:SSZ"}. If this shape changes, change `prove` and the shared fixture
ui/apps/margin-cli/tests/helpers/health.ts (HEALTH_BODY) in the same commit, or `margin chat` will refuse the real store.
"""

import json
import re
import threading
import urllib.request

from chatstore.db import Store
from chatstore.server import make_server


def test_health_answers_the_shape_margin_cli_proves_a_store_by():
    server = make_server(Store(":memory:"), 0, None)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/health") as r:
            body = json.load(r)
        assert r.status == 200
        assert set(body) == {"ok", "build", "started"}
        assert body["ok"] is True
        assert isinstance(body["build"], str) and body["build"] != ""
        assert isinstance(body["started"], str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", body["started"])
    finally:
        server.shutdown()
