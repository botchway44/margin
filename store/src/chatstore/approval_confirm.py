"""The person's yes, on this Mac, for replacing the approval key.

The store cannot see the desktop app's dialog, and anything a caller sends could be made up by a script. So the store
asks for itself: a native macOS dialog started by the store process. A web page, a model or a remote caller can start
the question but cannot answer it. The words are fixed here, never taken from the request.
"""

from __future__ import annotations

import subprocess
import sys

BUTTON = "Replace key"
TEXT = (
    "Margin was asked to replace this computer's approval key.\\n\\n"
    "Every task you approved will stop counting until you approve it again. "
    "If you did not just choose this in Margin, press Cancel."
)
SCRIPT = f'display dialog "{TEXT}" with title "Margin" with icon caution buttons {{"Cancel", "{BUTTON}"}} default button "Cancel" cancel button "Cancel" giving up after 120'


def native_confirm() -> bool:
    """True only when the person pressed the Replace button. No dialog, no answer or a timeout is a no."""
    if sys.platform != "darwin":
        return False
    done = subprocess.run(["osascript", "-e", SCRIPT], capture_output=True, text=True, timeout=130, check=False)
    return done.returncode == 0 and f"button returned:{BUTTON}" in done.stdout and "gave up:true" not in done.stdout
