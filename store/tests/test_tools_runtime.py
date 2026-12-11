"""Behaviour tests for the tool_args block in run.sh."""

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUN_SH = ROOT / "run.sh"


def _run_block(tools: str, runtime: str) -> list[str]:
    """Extract the tool_args block from run.sh, run it in bash, return the arg list."""
    lines = RUN_SH.read_text().splitlines()
    start = next(i for i, l in enumerate(lines) if l.startswith("tool_args=()"))
    end = next(i for i, l in enumerate(lines) if "--tools-runtime" in l)
    block = "\n".join(lines[start : end + 1])
    script = block + '\nprintf "%s\\n" "${tool_args[@]}"'
    r = subprocess.run(
        ["bash", "-c", script],
        capture_output=True, text=True,
        env={"TOOLS": tools, "TOOLS_RUNTIME": runtime, "PATH": "/usr/bin:/bin"},
    )
    assert r.returncode == 0, r.stderr
    return r.stdout.splitlines()


def test_all_tools_with_runtime():
    """TOOLS=all + runtime → --tools all and --tools-runtime docker:ubuntu."""
    args = _run_block("all", "docker:ubuntu")
    assert args[args.index("--tools") + 1] == "all"
    assert args[args.index("--tools-runtime") + 1] == "docker:ubuntu"


def test_none_tools_no_runtime():
    """TOOLS=none with a runtime → no --tools-runtime flag or value."""
    args = _run_block("none", "docker:ubuntu")
    assert "--tools-runtime" not in args
    assert "docker:ubuntu" not in args


def test_readonly_tools_with_runtime():
    """TOOLS=readonly → four read-only tool names and runtime flag when set."""
    args = _run_block("readonly", "docker:ubuntu")
    tools_val = args[args.index("--tools") + 1]
    for name in ("read_file", "file_glob_search", "grep_search", "get_info"):
        assert name in tools_val
    assert args[args.index("--tools-runtime") + 1] == "docker:ubuntu"


def test_readonly_tools_no_runtime():
    """TOOLS=readonly without runtime → four tool names, no --tools-runtime."""
    args = _run_block("readonly", "")
    tools_val = args[args.index("--tools") + 1]
    for name in ("read_file", "file_glob_search", "grep_search", "get_info"):
        assert name in tools_val
    assert "--tools-runtime" not in args


def test_empty_runtime_no_flag():
    """TOOLS_RUNTIME empty → no --tools-runtime regardless of TOOLS value."""
    args = _run_block("all", "")
    assert "--tools-runtime" not in args