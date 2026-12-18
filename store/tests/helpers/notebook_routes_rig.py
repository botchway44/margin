"""A route helper moved out of test_notebook_routes_moved.py."""

import json
import urllib.error
import urllib.request


def ask(server, path: str, body: dict | None = None) -> tuple[int, dict]:
    url = f"http://127.0.0.1:{server.server_port}{path}"
    request = urllib.request.Request(
        url,
        data=None if body is None else json.dumps(body).encode(),
        headers={"content-type": "application/json", "x-margin-ui": "1"},
    )
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)
