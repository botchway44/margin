"""The person's own signed-in browser (a window of the desktop app, reached through the bridge)."""

from __future__ import annotations

from .base import ConnectorError, tool_definition
from .web import BROWSER_NOTE, BrowserConnector

UPLOAD = tool_definition("browser_upload", "Attach a file of the chat's work folder to a file box of a page in the app browser. Chat only: a job cannot ask the person.",
                         {"tab": {"type": "string"}, "ref": {"type": "integer"}, "file": {"type": "string"}}, ["tab", "ref", "file"])
PROMPT = """This job uses the person's signed-in browser: pages you open there are already logged in as them (their mail, accounts and so on), so you can act as them. Be careful and do only what the job asks. If a page asks you to log in, do NOT type a password: call hand_over with needs="input" and say "Log in to <site> in Margin's browser, then I'll try again", then finish. You have at most 4 tabs."""
REASON = "the Margin app was closed: this run used the background browser, signed out"
FALLBACK = ("The person's browser is not available for this run (the Margin app was closed), so you have the background browser, which is signed out. "
                   'If a page needs a login, call hand_over with needs="input".')


class SignedInBrowser(BrowserConnector):
    id = "signed_in_browser"
    label = "My signed-in browser"
    description = "Opens pages as you, on sites you are already logged in to. It only works while the Margin app is open, and it never types a password."
    read_only = False  # it can click and type as the person
    tag = "signedIn"  # the name in approvals signed before connectors existed
    legacy_keys = ("signedIn",)
    permission_reads = ("browser_snapshot", "browser_screenshot")  # reading a page as the person is its own level: acting is a separate setting, and is not covered by it
    permission_own = ("browser_eval", "browser_upload")  # running code, and sending a file, as the person are their own levels: Acting as you being Always allow never covers them
    chat_only = ("browser_upload",)  # a file leaves the computer only in a chat, where the person can be asked (the other tools of C-389 are chat-only too, and are not listed here: a job never offers them)
    permission_everything = True  # the one switch for reading, acting and running code together; Blocked at any level still wins
    fallback_to = "web"  # the app closed at the start of a run: the hidden browser does the whole run, signed out (agent_run.py)
    fallback_reason = REASON
    fallback_prompt = FALLBACK
    strict_default = True  # nothing is allowed without asking until the person says so
    scope_key = "run"  # the desktop app keeps tabs per run
    timed = True
    keywords = ()

    def available(self) -> bool:
        """Is the person's browser there right now? It is only while the Margin app is open and asking for work (bridge.py)."""
        connected = getattr(self.driver, "connected", None)
        return bool(connected()) if callable(connected) else self.usable()

    def tools(self) -> list[dict]:
        return [*super().tools(), UPLOAD]  # listed so its level can be saved (permissions_routes.put); a job is never offered it (chat_only)

    def legacy(self, fields: dict) -> tuple[bool, dict | None]:
        value = fields.get("signedIn")
        if value is None:
            return False, None
        if not isinstance(value, bool):
            raise ConnectorError("signedIn must be true or false")
        return True, ({"connector": self.id} if value else None)

    def prompt(self, grant: dict, job: dict) -> str:
        return f"{PROMPT} {BROWSER_NOTE}"
