"""Google test objects moved out of test_google.py (also used by the manual check in evals/google_local_check.py)."""

import json

CLIENT = "fake-123.apps.googleusercontent.com"


def client_file(secret: str | None = "fake-secret-1", client_id: str = CLIENT) -> str:
    """What Google Cloud Console's "Download JSON" gives for a Desktop-app client (obviously fake values)."""
    installed = {
        "client_id": client_id,
        "project_id": "fake-project",
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
        "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs",
        "redirect_uris": ["http://localhost"],
    }
    if secret:
        installed["client_secret"] = secret
    return json.dumps({"installed": installed})


UI_ORIGIN = "http://127.0.0.1:8123"


UI_HEADERS = {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-site"}
