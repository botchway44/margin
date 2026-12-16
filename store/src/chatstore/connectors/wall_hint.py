"""The app-written note for a page that is a login wall (the hidden browser says `wall: {why}`, see browser/wall_probe.py).

Only the four fixed reasons are accepted and only the app's own words are used, so a page can never write the note, and the note holds no word of a page.
It is placed on the FIRST line of a result, before the fence that marks a page's text as a stranger's.
"""

from __future__ import annotations

_WHAT = {
    "status": "This page needs a login (the site answered 401/403).",
    "redirect": "This page needs a login (it sent you to a sign-in page).",
    "captcha": "This page shows a robot check (CAPTCHA).",
    "password": "This page needs a login (a sign-in form and little else).",
}
_JOB = "This browser is signed out and cannot log in: do not type a password; call hand_over with needs=\"input\" and say which site, or say so in your report."


def job_note(reply: dict) -> str:
    """The line to put first in a job's result, or "" when the reply does not say the page is a wall."""
    wall = reply.get("wall")
    why = wall.get("why") if isinstance(wall, dict) else None
    return f"[Margin] {_WHAT[why]} {_JOB}\n" if isinstance(why, str) and why in _WHAT else ""
