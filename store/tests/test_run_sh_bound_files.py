"""run.sh and the model's own drafter and vision files (docs/plans/change-model.md 3.3, 3.5; C-333 S2).

With MODEL_FILE set the blind `mtp*`/`mmproj*` search is OFF: the drafter comes only from MTP_FILE, vision only from MMPROJ_FILE, a missing key means none.
An install made before that (MODEL_FILE or the plain search, with an `mtp*` file beside the model) must start with the SAME arguments as before:
`models_migrate.py` records the file the old search would have picked. A fake llama-server records its argv; the data folder is a temp folder shaped like the
maintainer's (Qwen4 in three shards, a drafter beside it, no vision file). Nothing here touches a real ~/.margin.
"""

from __future__ import annotations

import json
from pathlib import Path

from test_run_sh_model_files import gguf, model_arg, run

SHARDS = [f"Qwen4-35B-A3B-Q4_K_M-{n:05d}-of-00003.gguf" for n in (1, 2, 3)]
DRAFTER = "mtp-Qwen4-35B-A3B-Q4_0.gguf"


def owner_layout(tmp: Path) -> Path:
    """The shape of a real install: Qwen4's three shards and a drafter in models/, no vision file."""
    models = tmp / "data" / "models"
    for name in (*SHARDS, DRAFTER):
        gguf(models / name)
    return models


def flag(args: str, name: str) -> str | None:
    lines = args.splitlines()
    return lines[lines.index(name) + 1] if name in lines else None


def test_the_owner_layout_with_model_file_starts_with_the_same_drafter_as_before(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    args, err, _ = run(tmp_path, f"MODEL_FILE={SHARDS[0]}\n")
    assert model_arg(args) == str(models / SHARDS[0]), err
    assert flag(args, "--spec-draft-model") == str(models / DRAFTER)  # the file the old blind search found
    assert flag(args, "--spec-type") == "draft-mtp" and flag(args, "--spec-draft-n-max") == "2"
    assert "--mmproj" not in args.splitlines()  # no vision file in this layout


def test_the_owner_layout_is_recorded_so_later_starts_do_not_search(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    run(tmp_path, f"MODEL_FILE={SHARDS[0]}\n")
    env = (tmp_path / "data" / "server.env").read_text().splitlines()
    assert f"MTP_FILE={DRAFTER}" in env and f"MODEL_FILE={SHARDS[0]}" in env
    entry = json.loads((tmp_path / "data" / "models.json").read_text())["entries"][0]
    assert entry["files"] == SHARDS and entry["drafter"]["name"] == DRAFTER and entry["source"] == "found" and "vision" not in entry
    again, _, _ = run(tmp_path, (tmp_path / "data" / "server.env").read_text())  # a second start: same arguments
    assert flag(again, "--spec-draft-model") == str(models / DRAFTER)


def test_without_model_file_the_legacy_search_is_unchanged(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    args, err, _ = run(tmp_path, "CONTEXT=8192\n")
    assert model_arg(args) == str(models / SHARDS[0]), err
    assert flag(args, "--spec-draft-model") == str(models / DRAFTER)
    assert not (tmp_path / "data" / "models.json").exists()  # nothing migrated: MODEL_FILE is not set


def bound(tmp: Path, extra_env: str = "") -> None:
    """The state after the store has taken over: models.json exists (nothing is adopted any more)."""
    (tmp / "data").mkdir(parents=True, exist_ok=True)
    (tmp / "data" / "models.json").write_text(json.dumps({"version": 1, "entries": []}))
    assert extra_env is not None


def test_model_file_set_and_an_unrelated_drafter_beside_it_means_no_drafter(tmp_path: Path) -> None:
    models = tmp_path / "data" / "models"
    gguf(models / "mine.gguf")
    gguf(models / "mtp-other-model.gguf")
    gguf(models / "mmproj-other-model.gguf")
    bound(tmp_path)
    args, err, _ = run(tmp_path, "MODEL_FILE=mine.gguf\n")
    assert model_arg(args) == str(models / "mine.gguf"), err
    lines = args.splitlines()
    assert "--spec-draft-model" not in lines and "--spec-type" not in lines and "--mmproj" not in lines
    assert "this model has no vision file" in err


def test_positive_control_with_mtp_file_and_mmproj_file_set_both_appear(tmp_path: Path) -> None:
    models = tmp_path / "data" / "models"
    gguf(models / "mine.gguf")
    gguf(models / "mtp-mine.gguf")
    gguf(models / "mmproj-mine.gguf")
    gguf(models / "mtp-other-model.gguf")
    bound(tmp_path)
    args, err, _ = run(tmp_path, "MODEL_FILE=mine.gguf\nMTP_FILE=mtp-mine.gguf\nMMPROJ_FILE=mmproj-mine.gguf\n")
    assert flag(args, "--spec-draft-model") == str(models / "mtp-mine.gguf"), err
    assert flag(args, "--mmproj") == str(models / "mmproj-mine.gguf")


def test_a_bound_name_that_is_not_a_model_is_ignored_cleanly(tmp_path: Path) -> None:
    models = tmp_path / "data" / "models"
    gguf(models / "mine.gguf")
    (models / "mtp-bad.gguf").write_bytes(b"not a model")
    bound(tmp_path)
    args, _, _ = run(tmp_path, "MODEL_FILE=mine.gguf\nMTP_FILE=mtp-bad.gguf\nMMPROJ_FILE=../x.gguf\nDRAFTER=on\n")
    assert "--spec-draft-model" not in args.splitlines() and "--mmproj" not in args.splitlines()
    assert model_arg(args) == str(models / "mine.gguf")


def test_drafter_off_in_server_env_still_turns_a_bound_drafter_off(tmp_path: Path) -> None:
    models = tmp_path / "data" / "models"
    gguf(models / "mine.gguf")
    gguf(models / "mtp-mine.gguf")
    bound(tmp_path)
    args, _, _ = run(tmp_path, "MODEL_FILE=mine.gguf\nMTP_FILE=mtp-mine.gguf\nDRAFTER=off\n")
    assert "--spec-draft-model" not in args.splitlines()


def test_a_model_in_the_environment_keeps_the_old_search(tmp_path: Path) -> None:
    models = tmp_path / "other"
    gguf(models / "x.gguf")
    gguf(models / "mtp-x.gguf")
    args, _, _ = run(tmp_path, "", extra={"MODEL": str(models / "x.gguf")})
    assert flag(args, "--spec-draft-model") == str(models / "mtp-x.gguf")


def test_active_model_json_is_written_and_matches_the_arguments(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    args, _, _ = run(tmp_path, f"MODEL_FILE={SHARDS[0]}\n")
    active = json.loads((tmp_path / "data" / "active-model.json").read_text())
    assert active["model"] == model_arg(args) == str(models / SHARDS[0])
    assert active["drafter"] == flag(args, "--spec-draft-model") and active["vision"] is None
    assert active["modelSource"] == "bound" and active["drafterSource"] == "bound" and active["visionSource"] is None


def test_active_model_json_says_search_for_the_legacy_layout_and_null_when_the_drafter_is_off(tmp_path: Path) -> None:
    owner_layout(tmp_path)
    args, _, _ = run(tmp_path, "DRAFTER=off\n")
    active = json.loads((tmp_path / "data" / "active-model.json").read_text())
    assert active["modelSource"] == "search" and active["drafter"] is None and "--spec-draft-model" not in args.splitlines()


def test_the_active_file_survives_a_quote_in_a_path(tmp_path: Path) -> None:
    folder = tmp_path / 'we"ird'
    gguf(folder / "x.gguf")
    run(tmp_path, "", extra={"MODEL": str(folder / "x.gguf")})
    assert json.loads((tmp_path / "data" / "active-model.json").read_text())["model"] == str(folder / "x.gguf")


def test_a_failed_migration_keeps_the_old_search(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    broken = tmp_path / "bin2"
    broken.mkdir()
    (broken / "python3").write_text(f'#!/bin/sh\ncase "$*" in *models_migrate*) exit 1 ;; esac\nexec "{tmp_path / "bin" / "python3"}" "$@"\n')  # the harness stub runs after
    (broken / "python3").chmod(0o755)
    args, err, _ = run(tmp_path, f"MODEL_FILE={SHARDS[0]}\n", extra={"MARGIN_PYTHON": str(broken / "python3")})
    assert flag(args, "--spec-draft-model") == str(models / DRAFTER), err
    assert "the migration did not run" in err
