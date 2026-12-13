"""Margin's own abilities as tool sources: one source per connector in the registry (connectors/), wrapped, never changed.

The connectors keep working exactly as they did for jobs with an `access` list. A tool of a built-in source is hashed from its
source, its name and the connector's `contract` version (base.fixed_basis), not from its words.
"""

from __future__ import annotations

from ..connectors.base import Account, Connector, ConnectorError, Registry, ToolReply
from .base import READ_NO, READ_YES, Catalog, ToolInfo, ToolSource, fixed_basis


class BuiltInSource(ToolSource):
    kind = "built_in"
    origin = "Built in"
    results_untrusted = False

    def __init__(self, connector: Connector) -> None:
        self.connector = connector
        self.id = connector.id
        self.label = connector.label
        self.description = connector.description
        self.has_instances = connector.has_accounts
        self.max_instances = connector.max_accounts
        self.excludes = connector.excludes
        self.private_data = connector.private_data
        self.chat_only = frozenset(connector.chat_only)  # tools a scheduled task may not be given (jobtools.build_record)

    def available(self) -> bool:
        return self.connector.usable()

    def setup_needed(self) -> str | None:
        return self.connector.setup_needed()

    def identity(self) -> str:
        return f"builtin|{self.connector.signature_tag}"

    def instances(self) -> list[Account]:
        return self.connector.accounts() if self.connector.has_accounts else []

    def normalize_instance(self, raw: object) -> str:
        try:
            return self.connector.normalize_account(raw)
        except ConnectorError as error:
            raise ValueError(str(error)) from error

    def catalog(self, timeout: float) -> Catalog:
        tools = []
        for definition in self.connector.tools():
            fn = definition["function"]
            label = READ_YES if self.connector.read_label(fn["name"]) == "yes" else READ_NO  # a change tool of a read-only connector is still "changes"
            tools.append(ToolInfo.of(fn["name"], fn["name"], fn.get("description", ""), fn.get("parameters", {}), {}, label,
                                     fixed_basis(self.connector.signature_tag, fn["name"], self.connector.contract)))
        return Catalog(True, "", tools)

    def _grant(self, grant: dict) -> dict:
        return {"connector": self.id, "accounts": list(grant.get("instances", []))}

    def call(self, tool: str, args: dict, grant: dict, state: dict) -> ToolReply:
        return self.connector.run_tool(tool, args, self._grant(grant), state)

    def prompt(self, grant: dict, job: dict) -> str:
        return self.connector.prompt(self._grant(grant), job)

    def finish(self, state: dict) -> None:
        self.connector.finish(state)


class BuiltInSources:
    """A provider for the catalog: the built-in sources, one per connector."""

    def __init__(self, registry: Registry) -> None:
        self.registry = registry

    def __call__(self) -> list[ToolSource]:
        return [BuiltInSource(c) for c in self.registry.all()]
