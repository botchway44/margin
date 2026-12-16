"""C-422 Slice 3: how the hidden browser's own proxy container is made (browser_proxy.py, browser.py). The commands are plain lists, so no Docker is needed."""

from __future__ import annotations

import stat
from pathlib import Path

from chatstore.browser import HeadlessBrowser
from chatstore.sandbox import Sandbox


def made(tmp_path: Path) -> HeadlessBrowser:
    return HeadlessBrowser(Sandbox(tmp_path / "sb", prefix="unit"), files=tmp_path / "files", local_dir=tmp_path / "mirror")


def test_without_the_mirror_the_browser_is_made_exactly_as_before(tmp_path: Path) -> None:
    hb = HeadlessBrowser(Sandbox(tmp_path / "sb", prefix="unit"), files=tmp_path / "files")
    command = hb.container_command()
    assert hb.proxy is None and "HTTP_PROXY=http://proxy:3128" in command and "PROXY_URL=http://proxy:3128" in command
    assert not any("local-access" in part or "--label" == part for part in command)


def test_the_proxy_container_has_the_gateway_the_mirror_folder_read_only_and_no_secret_in_its_arguments(tmp_path: Path) -> None:
    hb = made(tmp_path)
    assert hb.proxy is not None
    proxy_env, browser_env = hb.proxy.env_files()
    command = hb.proxy.command(proxy_env, "open")
    joined = " ".join(command)
    assert ["--add-host", "margin-mac:host-gateway"] == command[command.index("--add-host") : command.index("--add-host") + 2]
    assert f"{tmp_path / 'mirror'}:/local-access:ro" in joined and "/egress_local.py:ro" in joined and "/proxy.py:ro" in joined
    assert "PROXY_GATEWAY=margin-mac" in command and "PROXY_LOCAL_DIR=/local-access" in command and "PROXY_MODE=open" in command
    secret = (tmp_path / "sb" / "browser-proxy-secret").read_text().strip()
    assert len(secret) >= 32 and secret not in joined and secret not in " ".join(hb.container_command(browser_env))
    assert "--env-file" in command and str(proxy_env) in command


def test_the_secret_is_kept_in_private_files_and_is_stable_across_calls(tmp_path: Path) -> None:
    hb = made(tmp_path)
    assert hb.proxy is not None
    first = hb.proxy.env_files()
    again = hb.proxy.env_files()
    for path in (*first, tmp_path / "sb" / "browser-proxy-secret"):
        assert stat.S_IMODE(path.stat().st_mode) == 0o600, path
    assert first == again
    secret = (tmp_path / "sb" / "browser-proxy-secret").read_text().strip()
    assert first[0].read_text() == f"PROXY_LOCAL_SECRET={secret}\n" and first[1].read_text() == f"PROXY_CHAT_SECRET={secret}\n"


def test_the_browser_container_uses_the_proxy_with_job_credentials_for_tools_and_mounts_the_mirror_read_only(tmp_path: Path) -> None:
    hb = made(tmp_path)
    assert hb.proxy is not None
    _, browser_env = hb.proxy.env_files()
    command = hb.container_command(browser_env)
    assert "PROXY_URL=http://browser-proxy:3128" in command  # the daemon names its own per-context credentials
    assert "HTTP_PROXY=http://job:job@browser-proxy:3128" in command  # pip and the like: no secret
    joined = " ".join(command)
    assert f"{tmp_path / 'mirror'}:/local-access:ro" in joined and "/opt/egress/egress_local.py:ro" in joined and "LOCAL_DIR=/local-access" in command
    assert "--network" in command and command[command.index("--network") + 1] == "unit-net"  # still the internal network: no way out but the proxy


def test_a_changed_container_gets_a_different_tag_so_it_is_made_again(tmp_path: Path) -> None:
    hb = made(tmp_path)
    assert hb.proxy is not None
    assert hb.proxy.tag("open") != hb.proxy.tag("allowlist")
    assert hb.proxy.browser_tag(tmp_path / "files") != hb.proxy.browser_tag(tmp_path / "other")
