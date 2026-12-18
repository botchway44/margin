"""Route helpers moved out of test_autopins.py."""

import json
import urllib.error
import urllib.request


def token_of(server) -> str:
    return json.load(
        urllib.request.urlopen(
            urllib.request.Request(
                f"http://127.0.0.1:{server.server_port}/api/ui-token",
                headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"},
            )
        )
    )["token"]


def hit(server, path: str, body: dict | None = None, token: str | None = ""):
    headers = {"content-type": "application/json"}
    if token is not None:
        headers["x-margin-ui"] = token_of(server) if token == "" else token
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}",
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers,
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)
