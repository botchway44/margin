"""The person's own signed-in browser (a window of the desktop app, reached through the bridge)."""

from __future__ import annotations

from .base import ConnectorError
from .web import BROWSER_NOTE, BrowserConnector

PROMPT = """This job uses the person's signed-in browser: pages you open there are already logged in as them (their mail, accounts and so on), so you can act as them. Be careful and do only what the job asks. If a page asks you to log in, do NOT type a password: call hand_over with needs="input" and say "Log in to <site> in Margin's browser, then I'll try again", then finish. You have at most 4 tabs."""


class SignedInBrowser(BrowserConnector):
    id = "signed_in_browser"
    label = "My signed-in browser"
    description = "Opens pages as you, on sites you are already logged in to. It only works while the Margin app is open, and it never types a password."
    read_only = False  # it can click and type as the person
    tag = "signedIn"  # the name in approvals signed before connectors existed
    legacy_keys = ("signedIn",)
    permission_reads = ("browser_snapshot",)  # reading a page as the person is its own level: acting is a separate setting, and is not covered by it
    permission_own = ("browser_eval",)  # running code as the person is its own level: Acting as you being Always allow never covers it
    permission_everything = True  # the one switch for reading, acting and running code together; Blocked at any level still wins
    strict_default = True  # nothing is allowed without asking until the person says so
    scope_key = "run"  # the desktop app keeps tabs per run
    timed = True
    keywords = ()

    def legacy(self, fields: dict) -> tuple[bool, dict | None]:
        value = fields.get("signedIn")
        if value is None:
            return False, None
        if not isinstance(value, bool):
            raise ConnectorError("signedIn must be true or false")
        return True, ({"connector": self.id} if value else None)

    def prompt(self, grant: dict, job: dict) -> str:
        return f"{PROMPT} {BROWSER_NOTE}"
