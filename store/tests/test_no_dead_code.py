"""No dead code in store/src/chatstore/ (C-62). Uses Python's ast module (stdlib only) to find unused functions,
classes, and module-level variables. Findings that are false positives (dynamic dispatch, protocol methods,
re-exports, __all__ members) are listed in dead-code-allowlist.txt with a reason, same format as
vendor-names-allowlist.txt: path|name|reason."""

import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "store" / "src" / "chatstore"
ALLOWLIST = Path(__file__).parent / "dead-code-allowlist.txt"

# Names that are never dead code (dunder methods, protocol members, etc.)
_NEVER_DEAD = re.compile(r"^_.*|^__.*__$|^test_|^conftest$")


def _allowlist() -> set[tuple[str, str]]:
    """Parse dead-code-allowlist.txt into (relative_path, name) pairs."""
    if not ALLOWLIST.exists():
        return set()
    out: set[tuple[str, str]] = set()
    for line in ALLOWLIST.read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            parts = [p.strip() for p in line.split("|", 2)]
            assert len(parts) == 3 and parts[2], f"allowlist line needs path|name|reason: {line}"
            out.add((parts[0], parts[1]))
    return out


def _collect_defined(py_file: Path) -> set[str]:
    """Return top-level function and class names defined in a file."""
    tree = ast.parse(py_file.read_text())
    names: set[str] = set()
    for node in ast.iter_child_nodes(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    names.add(target.id)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
    return names


def _collect_used_across_all_files() -> set[str]:
    """Collect all names that are imported, referenced, or called anywhere in the store source or tests."""
    used: set[str] = set()
    # Scan all .py files in src and tests
    for py_file in list(SRC.rglob("*.py")) + list((ROOT / "store" / "tests").rglob("*.py")):
        try:
            tree = ast.parse(py_file.read_text())
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Name):
                used.add(node.id)
            elif isinstance(node, ast.Attribute):
                # obj.attr — collect attr
                used.add(node.attr)
            elif isinstance(node, ast.ImportFrom):
                for alias in node.names:
                    used.add(alias.asname or alias.name)
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    used.add(alias.asname or alias.name.split(".")[0])
    return used


def test_no_dead_code() -> None:
    """Find top-level functions/classes/variables defined in store/src/chatstore/ that are never used anywhere."""
    used = _collect_used_across_all_files()
    ok = _allowlist()
    found: list[str] = []

    for py_file in sorted(SRC.rglob("*.py")):
        rel = str(py_file.relative_to(ROOT))
        defined = _collect_defined(py_file)
        for name in sorted(defined):
            if _NEVER_DEAD.match(name):
                continue
            if name in used:
                continue
            if (rel, name) in ok:
                continue
            found.append(f"{rel}: {name}")

    assert not found, (
        "dead code found (remove it or add to dead-code-allowlist.txt with a reason):\n"
        + "\n".join(found)
    )


def test_every_allowlist_line_is_still_needed() -> None:
    """Every line in the allowlist must still match a real finding."""
    used = _collect_used_across_all_files()
    still_dead: set[tuple[str, str]] = set()

    for py_file in sorted(SRC.rglob("*.py")):
        rel = str(py_file.relative_to(ROOT))
        defined = _collect_defined(py_file)
        for name in defined:
            if _NEVER_DEAD.match(name):
                continue
            if name not in used:
                still_dead.add((rel, name))

    for rel, name in _allowlist():
        assert (rel, name) in still_dead, f"{rel}:{name} is in the allowlist but is no longer dead — remove the line"