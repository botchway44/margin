"""The fake desktop app moved out of test_bridge.py (other tests that need a signing desktop use it)."""

import threading

TOKEN = "t" * 32


class FakeDesktop(threading.Thread):
    """Plays the desktop app: answers bridge requests from a fake page."""

    def __init__(self, bridge):
        super().__init__(daemon=True)
        self.bridge = bridge
        self.seen: list[dict] = []
        self.stop = threading.Event()
        bridge.hello(TOKEN)
        self.start()

    def run(self):
        while not self.stop.is_set():
            request = self.bridge.next(TOKEN, 0.2)
            if request is None:
                continue
            self.seen.append(request)
            reply = (
                {
                    "ok": True,
                    "tab": 5,
                    "url": request.get("url", ""),
                    "title": "Cookies",
                }
                if request["action"] == "open"
                else {
                    "ok": True,
                    "title": "Cookies",
                    "url": "https://x.test/",
                    "items": [],
                    "text": '{"cookies": {"margin": "yes"}}',
                }
            )
            self.bridge.result(TOKEN, request["id"], reply)
