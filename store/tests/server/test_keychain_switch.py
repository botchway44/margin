"""MARGIN_KEYCHAIN: a throwaway store (client tests) must never reach the person's real macOS Keychain."""

import pytest

from chatstore import keychain
from chatstore.keychain import MemoryKeychain, SecurityKeychain, default_keychain


@pytest.fixture(autouse=True)
def _has_security(monkeypatch):
    # pretend `security` exists, so only the switch decides
    monkeypatch.setattr(SecurityKeychain, "available", staticmethod(lambda binary="/usr/bin/security": True))


def test_unset_keeps_the_production_choice(monkeypatch):
    monkeypatch.delenv("MARGIN_KEYCHAIN", raising=False)
    assert isinstance(default_keychain(), SecurityKeychain)


def test_memory_is_memory(monkeypatch):
    monkeypatch.setenv("MARGIN_KEYCHAIN", "memory")
    assert isinstance(default_keychain(), MemoryKeychain)


@pytest.mark.parametrize("value", ["", "Memory ", "mem", "real", "security ", "0", "off", "yes"])
def test_anything_but_exactly_security_fails_closed_to_memory(monkeypatch, value):
    monkeypatch.setenv("MARGIN_KEYCHAIN", value)
    assert isinstance(default_keychain(), MemoryKeychain)


def test_security_asks_for_the_real_one_explicitly(monkeypatch):
    monkeypatch.setenv("MARGIN_KEYCHAIN", "security")
    assert isinstance(default_keychain(), SecurityKeychain)
    assert keychain.default_keychain is default_keychain
