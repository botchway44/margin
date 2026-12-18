"""run.sh, the desktop app's first-run check (desktop/lib.js findChatModel) and the store (models_state.find_chat_model) must pick the SAME chat model from the same folders.

Each case builds one throwaway home and data folder, runs the real run.sh (stubbed llama-server) and the real node findChatModel on it, and compares."""

from __future__ import annotations

import shutil
import subprocess
from collections.abc import Callable
from pathlib import Path

import pytest
from repo_paths import REPO
from test_run_sh_model_files import gguf, model_arg, run

from chatstore.models_state import find_chat_model

NODE = shutil.which("node") or "/opt/homebrew/opt/node@24/bin/node"
SCRIPT = """
const { findChatModel } = require(process.argv[1]);
const env = JSON.parse(process.argv[2]);
const found = findChatModel(env, require('node:fs'));
process.stdout.write(found ?? '');
"""

Setup = Callable[[Path, Path], str]  # (home, data) -> contents of server.env


def junk(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"not a model")
    return path


def upper_extension_search(home: Path, data: Path) -> str:
    gguf(data / "models" / "Big.GGUF")
    return ""


def upper_extension_model_file(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-first.gguf")
    gguf(data / "models" / "Mine.GGUF")
    return "MODEL_FILE=Mine.GGUF\n"


def bad_first_line_then_good(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-first.gguf")
    gguf(data / "models" / "mine.gguf")
    return "MODEL_FILE=../bad.gguf\nMODEL_FILE=mine.gguf\n"


def good_first_line_then_other(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-first.gguf")
    gguf(data / "models" / "mine.gguf")
    gguf(data / "models" / "other.gguf")
    return "MODEL_FILE=mine.gguf\nMODEL_FILE=other.gguf\n"


def only_bad_lines(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-first.gguf")
    return "MODEL_FILE=a/b.gguf\nMODEL_FILE=-x.gguf\n"


def data_folder_before_lm_studio(home: Path, data: Path) -> str:
    gguf(home / ".lmstudio" / "models" / "x" / "x.gguf")
    gguf(data / "models" / "y.gguf")
    return ""


def home_margin_folder_is_not_searched_when_data_is_elsewhere(home: Path, data: Path) -> str:
    gguf(home / ".margin" / "models" / "z.gguf")
    gguf(home / ".lmstudio" / "models" / "x.gguf")
    return ""


def junk_first_then_real(home: Path, data: Path) -> str:
    junk(data / "models" / "a-junk.gguf")
    gguf(data / "models" / "b-real.gguf")
    return ""


def falls_through_to_cache_folder(home: Path, data: Path) -> str:
    junk(data / "models" / "a-junk.gguf")
    gguf(home / ".cache" / "llama.cpp" / "c.gguf")
    return ""


def later_shards_are_never_first_shards(home: Path, data: Path) -> str:
    for n in (2, 9, 10, 11, 15, 19, 20, 99, 100, 150):
        gguf(data / "models" / f"a-{n:05d}-of-00200.gguf")
    gguf(data / "models" / "z-single.gguf")
    return ""


def first_shard_is_picked(home: Path, data: Path) -> str:
    for n in (1, 11, 12):
        gguf(data / "models" / f"big-{n:05d}-of-00012.gguf")
    return ""


def last_line_without_newline(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-first.gguf")
    gguf(data / "models" / "mine.gguf")
    return "MODEL_FILE=mine.gguf"  # no final newline


def upper_case_later_shard_is_never_first(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-00002-OF-00003.gguf")
    gguf(data / "models" / "z.gguf")
    return ""


def upper_case_first_shard_is_picked(home: Path, data: Path) -> str:
    gguf(data / "models" / "a-00002-OF-00003.GGUF")
    gguf(data / "models" / "a-00001-OF-00003.GGUF")
    return ""


def four_folders_down_is_found(home: Path, data: Path) -> str:
    gguf(data / "models" / "a" / "b" / "c" / "d" / "deep4.gguf")  # find -maxdepth 5: the file is at depth 5
    return ""


def five_folders_down_is_not_found(home: Path, data: Path) -> str:
    gguf(data / "models" / "a" / "b" / "c" / "d" / "e" / "too-deep.gguf")  # depth 6: all three leave it out and fall through
    gguf(home / ".lmstudio" / "models" / "x.gguf")
    return ""


CASES: list[Setup] = [
    four_folders_down_is_found,
    five_folders_down_is_not_found,
    last_line_without_newline,
    upper_case_later_shard_is_never_first,
    upper_case_first_shard_is_picked,
    later_shards_are_never_first_shards,
    first_shard_is_picked,
    upper_extension_search,
    upper_extension_model_file,
    bad_first_line_then_good,
    good_first_line_then_other,
    only_bad_lines,
    data_folder_before_lm_studio,
    home_margin_folder_is_not_searched_when_data_is_elsewhere,
    junk_first_then_real,
    falls_through_to_cache_folder,
]


# What both must pick, where the case is about a rule and not only about agreeing (the file name, not the whole path).
EXPECTED = {
    "four_folders_down_is_found": "deep4.gguf",
    "five_folders_down_is_not_found": "x.gguf",
    "last_line_without_newline": "mine.gguf",
    "upper_case_later_shard_is_never_first": "z.gguf",
    "upper_case_first_shard_is_picked": "a-00001-OF-00003.GGUF",
    "upper_extension_search": "Big.GGUF",
    "upper_extension_model_file": "Mine.GGUF",
    "bad_first_line_then_good": "mine.gguf",
    "good_first_line_then_other": "mine.gguf",
    "later_shards_are_never_first_shards": "z-single.gguf",
    "first_shard_is_picked": "big-00001-of-00012.gguf",
    "data_folder_before_lm_studio": "y.gguf",
    "home_margin_folder_is_not_searched_when_data_is_elsewhere": "x.gguf",
}


@pytest.mark.parametrize("setup", CASES, ids=lambda f: f.__name__)
def test_run_sh_and_the_desktop_check_pick_the_same_model(tmp_path: Path, setup: Setup) -> None:
    if not Path(NODE).exists():
        pytest.skip("node is not installed")
    home, data = tmp_path / "home", tmp_path / "data"
    home.mkdir()
    data.mkdir()
    env_text = setup(home, data)
    args, err, _ = run(tmp_path, env_text)
    from_run_sh = model_arg(args)
    env_json = f'{{"HOME": "{home}", "MARGIN_DATA_DIR": "{data}"}}'
    from_desktop = subprocess.run([NODE, "-e", SCRIPT, str(REPO / "desktop" / "lib.js"), env_json], capture_output=True, text=True, check=True).stdout
    assert from_desktop == from_run_sh, (from_desktop, from_run_sh, err)
    from_store = find_chat_model(data, data / "server.env", home, {})  # the store's own twin (models_state.py), for the "no usable model" state
    assert (str(from_store) if from_store else "") == from_run_sh, (from_store, from_run_sh, err)
    assert from_run_sh != "", err  # every case here has a usable model
    if setup.__name__ in EXPECTED:
        assert Path(from_run_sh).name == EXPECTED[setup.__name__], from_run_sh
