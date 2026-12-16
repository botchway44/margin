"""Connectors: what a scheduled task may be given access to. See base.py. Add a connector here and nowhere else."""

from __future__ import annotations

from .base import Account, Connector, ConnectorError, Registry, tool_definition
from .board import Board
from .google_access import Google
from .memory import Memory
from .sandbox_access import Sandbox
from .signed_in import SignedInBrowser
from .web import Web


def default_registry(sandbox: object | None = None, headless: object | None = None, signed_in: object | None = None, google: object | None = None,
                     extra: tuple[Connector, ...] = ()) -> Registry:
    """The connectors this app knows, wired to the services it has. The ORDER is part of the approval signature: only ever add at the end.
    `extra` adds more (the tests use it)."""
    return Registry([Web(headless), Sandbox(sandbox), SignedInBrowser(signed_in), Google(google), Memory(), Board(), *extra])


__all__ = ["Account", "Connector", "ConnectorError", "Registry", "default_registry", "tool_definition"]
