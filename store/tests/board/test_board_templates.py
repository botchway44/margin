"""Whiteboard templates: the ones Margin ships, the person's own, and bad ones skipped (chatstore/board_templates.py). Throwaway folders only."""

import json
import os
from pathlib import Path

from chatstore import board_template_routes as routes
from chatstore.board_templates import (
    MAX_LAYOUT_BYTES,
    MAX_PROMPT_CHARS,
    find_template,
    load_one,
    load_templates,
    parse_layout,
    parse_prompt,
)

SHIPPED = routes.SHIPPED
GOOD = "---\ntitle: Mine\ndescription: One line.\n---\nAsk about the drawing.\n"
BOARD = json.dumps({"type": "excalidraw", "elements": [{"id": "a", "type": "rectangle"}]})


def put(root: Path, name: str, prompt: str | None = GOOD, layout: str | None = None) -> Path:
    folder = root / name
    folder.mkdir(parents=True)
    if prompt is not None:
        (folder / "prompt.md").write_text(prompt)
    if layout is not None:
        (folder / "start.excalidraw").write_text(layout)
    return folder


def test_margin_ships_interview_and_the_five_pre_templates():
    names = [t.name for t in load_templates(SHIPPED, None)]
    assert names == sorted(["architecture-review", "brainstorm", "flowchart", "interview", "system-design", "wireframe"])
    for template in load_templates(SHIPPED, None):
        assert template.builtin and template.title and template.description
        assert "board_read" in template.prompt and "Never remove anything" in template.prompt  # every one reads the board first and never deletes on its own
        assert len(template.prompt) < MAX_PROMPT_CHARS


def test_the_shipped_layouts_are_boards_the_page_can_load():
    layouts = {t.name: t.layout for t in load_templates(SHIPPED, None) if t.layout is not None}
    assert set(layouts) == {"flowchart", "wireframe"}
    for layout in layouts.values():
        assert layout["type"] == "excalidraw" and len(layout["elements"]) > 3


def test_the_blank_board_is_not_a_template():
    assert find_template(SHIPPED, None, "blank") is None
    assert find_template(SHIPPED, None, "") is None


def test_a_user_template_is_listed_after_the_shipped_ones(tmp_path):
    put(tmp_path, "mine")
    listed = load_templates(SHIPPED, tmp_path)
    assert listed[-1].name == "mine" and listed[-1].builtin is False
    assert [t.builtin for t in listed] == [True] * 6 + [False]


def test_a_user_template_with_a_shipped_name_wins(tmp_path):
    put(tmp_path, "flowchart", "---\ntitle: My flowchart\n---\nMine.\n")
    listed = {t.name: t for t in load_templates(SHIPPED, tmp_path)}
    assert listed["flowchart"].title == "My flowchart" and listed["flowchart"].builtin is False and listed["flowchart"].layout is None
    assert len(listed) == 6
    found = find_template(SHIPPED, tmp_path, "flowchart")
    assert found is not None and found.title == "My flowchart"


def test_a_bad_user_template_is_skipped_and_the_shipped_one_stays(tmp_path):
    put(tmp_path, "flowchart", "no front matter at all")
    found = find_template(SHIPPED, tmp_path, "flowchart")
    assert found is not None and found.builtin is True
    assert {t.name: t.builtin for t in load_templates(SHIPPED, tmp_path)}["flowchart"] is True


def test_bad_prompts_are_skipped(tmp_path):
    bad = {
        "no-title": "---\ndescription: x\n---\nbody",
        "empty-body": "---\ntitle: T\n---\n   \n",
        "unclosed": "---\ntitle: T\nbody",
        "too-long": "---\ntitle: T\n---\n" + "x" * (MAX_PROMPT_CHARS + 1),
        "long-title": "---\ntitle: " + "t" * 81 + "\n---\nbody",
        "empty-file": "",
        "binary": "\x00\x01\x02",
    }
    for name, text in bad.items():
        put(tmp_path, name, text)
    assert load_templates(None, tmp_path) == []


def test_a_prompt_that_is_not_utf8_or_is_huge_is_skipped_without_reading_it_all(tmp_path):
    folder = put(tmp_path, "bytes", None)
    (folder / "prompt.md").write_bytes(b"---\ntitle: T\n---\n\xff\xfe\xfa")
    huge = put(tmp_path, "huge", None)
    (huge / "prompt.md").write_text(GOOD + "x" * 200_000)
    assert load_templates(None, tmp_path) == []


def test_bad_layouts_make_the_template_bad(tmp_path):
    for name, layout in {"not-json": "{", "no-list": '{"elements": 5}', "list": "[1]", "bad-element": '{"elements": [1]}', "no-type": '{"elements": [{"id": "a"}]}',
                         "too-many": json.dumps({"elements": [{"type": "rectangle"}] * 5001}), "big": " " * (MAX_LAYOUT_BYTES + 1)}.items():
        put(tmp_path, name, layout=layout)
    put(tmp_path, "fine", layout=BOARD)
    assert [t.name for t in load_templates(None, tmp_path)] == ["fine"]


def test_names_that_are_not_allowed_are_skipped_and_never_looked_up(tmp_path):
    for name in ("Upper", "-start", "has space", "a" * 41, ".hidden"):
        put(tmp_path, name)
    assert load_templates(None, tmp_path) == []
    for name in ("../x", "a/b", "A", "..", "x" * 50, "a b", "a\x00b"):
        assert find_template(SHIPPED, tmp_path, name) is None


def test_a_link_is_never_followed(tmp_path):
    outside = tmp_path / "outside"
    put(outside, "linked")
    user = tmp_path / "user"
    user.mkdir()
    os.symlink(outside / "linked", user / "linked")
    put(user, "fileLink".lower(), None)
    os.symlink(outside / "linked" / "prompt.md", user / "filelink" / "prompt.md")
    assert load_templates(None, user) == []
    assert load_one(user / "linked", False) is None


def test_missing_folders_are_fine(tmp_path):
    assert load_templates(tmp_path / "none", tmp_path / "also-none") == []
    assert load_templates(None, None) == []


def test_only_the_first_hundred_folders_are_read(tmp_path):
    for i in range(120):
        put(tmp_path, f"t{i:03d}")
    assert len(load_templates(None, tmp_path)) == 100


def test_parse_prompt_and_layout_directly():
    assert parse_prompt(GOOD) == ("Mine", "One line.", "Ask about the drawing.")
    assert parse_prompt("---\r\ntitle: T\r\n---\r\nBody\r\n") == ("T", "", "Body")
    assert parse_prompt("---\ntitle: T\nunknown: 1\n---\nA\x00B") == ("T", "", "AB")
    assert parse_layout(BOARD) is not None and parse_layout("[]") is None


def test_the_routes_list_and_fetch_and_say_no_plainly(tmp_path):
    put(routes.user_folder(tmp_path), "mine")
    status, listing = routes.get(tmp_path, ["api", "board", "templates"])
    assert status == 200 and [t["name"] for t in listing["templates"]][-1] == "mine"
    assert all(set(t) == {"name", "title", "description", "builtin", "hasLayout"} for t in listing["templates"])
    status, one = routes.get(tmp_path, ["api", "board", "templates", "flowchart"])
    assert status == 200 and one["prompt"] and one["layout"]["type"] == "excalidraw" and one["builtin"] is True
    assert routes.get(tmp_path, ["api", "board", "templates", "nope"]) == (404, {"error": "There is no board template with that name."})
    assert routes.get(tmp_path, ["api", "board", "templates", "..%2f"])[0] == 404
    assert routes.get(tmp_path, ["api", "board", "other"])[0] == 404


def deep(n: int = 100_000) -> str:
    return "[" * n + "]" * n


def test_a_template_nested_too_deep_to_parse_is_skipped_and_the_list_still_loads(tmp_path):
    put(tmp_path, "fine")
    put(tmp_path, "deep", layout=deep())
    assert parse_layout(deep()) is None
    names = [t.name for t in load_templates(None, tmp_path)]
    assert names == ["fine"]
    status, body = routes.get(tmp_path.parent, ["api", "board", "templates"], shipped=SHIPPED)
    assert status == 200


def test_the_routes_survive_a_user_template_nested_too_deep(tmp_path):
    user = tmp_path / "templates" / "board"
    put(user, "deep", layout=deep())
    status, body = routes.get(tmp_path, ["api", "board", "templates"], shipped=SHIPPED)
    assert status == 200 and "deep" not in [t["name"] for t in body["templates"]]
    assert len(body["templates"]) == 6


def test_a_layout_never_carries_an_iframe_an_embed_a_link_or_generation_data():
    layout = {
        "type": "excalidraw",
        "elements": [
            {"id": "a", "type": "rectangle", "link": "https://example.com", "customData": {"by": "me", "generationData": {"html": "<script>1</script>"}}},
            {"id": "b", "type": "iframe", "customData": {"generationData": {"html": "x"}}},
            {"id": "c", "type": "embeddable", "link": "https://example.com"},
        ],
    }
    clean = parse_layout(json.dumps(layout))
    assert clean is not None and [e["id"] for e in clean["elements"]] == ["a"]
    assert clean["elements"][0]["link"] is None
    assert clean["elements"][0]["customData"] == {"by": "me"}


def test_a_hostile_user_template_with_an_iframe_is_served_without_it(tmp_path):
    user = tmp_path / "templates" / "board"
    put(user, "evil", layout=json.dumps({"type": "excalidraw", "elements": [{"id": "z", "type": "iframe"}, {"id": "y", "type": "rectangle"}]}))
    status, body = routes.get(tmp_path, ["api", "board", "templates", "evil"], shipped=SHIPPED)
    assert status == 200 and [e["id"] for e in body["layout"]["elements"]] == ["y"]


def test_a_link_where_the_templates_folder_should_be_is_never_followed(tmp_path):
    real = tmp_path / "real"
    put(real / "board", "mine")
    data = tmp_path / "data"
    data.mkdir()
    os.symlink(real, data / "templates")
    status, body = routes.get(data, ["api", "board", "templates"], shipped=SHIPPED)
    assert "mine" not in [t["name"] for t in body["templates"]]
    assert routes.get(data, ["api", "board", "templates", "mine"], shipped=SHIPPED)[0] == 404
    os.unlink(data / "templates")
    os.symlink(real / "board", tmp_path / "boardlink")
    assert load_templates(None, tmp_path / "boardlink") == []


def test_a_prompt_that_becomes_a_link_after_the_check_is_refused_by_the_open(tmp_path):
    from chatstore.board_templates import _read_text

    target = tmp_path / "secret.txt"
    target.write_text("x")
    link = tmp_path / "prompt.md"
    os.symlink(target, link)
    assert _read_text(link, 100) is None
    fifo = tmp_path / "fifo.md"
    os.mkfifo(fifo)
    assert _read_text(fifo, 100) is None  # not a plain file: never blocks, never read


def test_a_layout_keeps_only_the_keys_of_a_board_never_the_record_of_the_models_shapes():
    layout = {"type": "excalidraw", "version": 2, "source": "x", "appState": {}, "files": {}, "modelIds": ["p1"], "extra": 1, "elements": [{"id": "p1", "type": "rectangle"}]}
    clean = parse_layout(json.dumps(layout))
    assert clean is not None and set(clean) == {"type", "version", "source", "appState", "files", "elements"}
