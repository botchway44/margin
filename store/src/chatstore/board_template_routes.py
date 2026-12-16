"""GET /api/board/templates and /api/board/templates/<name>: the whiteboard templates a chat can start from (board_templates.py)."""

from __future__ import annotations

from pathlib import Path

from .board_templates import find_template, load_templates

SHIPPED = Path(__file__).resolve().parents[3] / "templates" / "board"


def user_folder(data_root: Path) -> Path:
    return data_root / "templates" / "board"


def get(data_root: Path, parts: list[str], shipped: Path = SHIPPED) -> tuple[int, dict]:
    user = user_folder(data_root)
    if parts == ["api", "board", "templates"]:
        return 200, {"templates": [t.summary() for t in load_templates(shipped, user)]}
    if len(parts) == 4 and parts[:3] == ["api", "board", "templates"]:
        found = find_template(shipped, user, parts[3])
        if found is None:
            return 404, {"error": "There is no board template with that name."}
        return 200, found.detail()
    return 404, {"error": "not found"}
