"""TOOLS_RUNTIME=docker:<image> in run.sh: the flag is passed to llama-server when set, and not when TOOLS=none."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUN_SH = ROOT / "run.sh"


def test_run_sh_reads_tools_runtime_from_environment():
    text = RUN_SH.read_text()
    assert 'TOOLS_RUNTIME="${TOOLS_RUNTIME:-}"' in text


def test_run_sh_passes_tools_runtime_flag_when_set():
    text = RUN_SH.read_text()
    # The line that appends --tools-runtime to tool_args when TOOLS_RUNTIME is non-empty and TOOLS is not none
    assert re.search(r'\[ -n "\$TOOLS_RUNTIME" \] && \[ "\$TOOLS" != "none" \] && tool_args\+=\(--tools-runtime "\$TOOLS_RUNTIME"\)', text)


def test_run_sh_shows_tools_runtime_in_summary():
    text = RUN_SH.read_text()
    # The echo line that shows the runtime in the startup summary
    assert 'echo "tools:      $TOOLS${TOOLS_RUNTIME:+ (in $TOOLS_RUNTIME)}"' in text


def test_tools_runtime_flag_is_not_passed_when_tools_is_none():
    """When TOOLS=none, the --tools-runtime flag must not be appended (the condition checks TOOLS != none)."""
    text = RUN_SH.read_text()
    # Find the line that appends --tools-runtime
    match = re.search(r'tool_args\+=\(--tools-runtime "\$TOOLS_RUNTIME"\)', text)
    assert match is not None
    # Check that it's guarded by TOOLS != none
    line_start = text.rfind("\n", 0, match.start()) + 1
    line_end = text.find("\n", match.end())
    line = text[line_start:line_end]
    assert '[ "$TOOLS" != "none" ]' in line
