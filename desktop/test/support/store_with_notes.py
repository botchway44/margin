"""The chat store with ONE extra, made-up connector ("notes"), for the Electron test that proves a connector the app has never
heard of shows up in the Access tab and the approval dialog with no change to either. Same arguments as `chatstore`."""

import chatstore.connectors as connectors
from chatstore.connectors import Account, Connector, ConnectorError, tool_definition


class Notes(Connector):
    id = "notes"
    label = "Notebooks"
    description = "Reads the notebooks you tick."
    has_accounts = True
    excludes = ("sandbox",)
    keywords = ("notebook",)

    def accounts(self):
        return [Account("home", "Home", "Plain text notes"), Account("work", "Work", "Plain text notes")]

    def tools(self):
        return [tool_definition("notes_read", "Read one notebook.", {"notebook": {"type": "string"}}, ["notebook"])]

    def run_tool(self, name, args, grant, state):
        raise ConnectorError("not used in this test")


_real = connectors.default_registry
connectors.default_registry = lambda **services: _real(**services, extra=(Notes(),))

import chatstore.server as server  # noqa: E402
from chatstore.google import GoogleAccounts  # noqa: E402
from chatstore.keychain import MemoryKeychain  # noqa: E402

# never the person's real Keychain: this store has no Google accounts at all
server.GoogleAccounts = lambda: GoogleAccounts(MemoryKeychain())
server.main()
