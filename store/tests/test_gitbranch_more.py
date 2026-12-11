"""More cases for chatstore.gitbranch: the shapes and limits the context-panel tests do not reach."""

from pathlib import Path

from chatstore.gitbranch import git_branch


def repo(root: Path, head: str | bytes) -> Path:
    """A folder whose .git is a real folder holding HEAD."""
    (root / ".git").mkdir(parents=True, exist_ok=True)
    (root / ".git" / "HEAD").write_bytes(head if isinstance(head, bytes) else head.encode())
    return root


def test_empty_head_file_gives_none(tmp_path: Path) -> None:
    assert git_branch(repo(tmp_path / "r", b"")) is None


def test_head_of_more_than_1024_bytes_gives_none(tmp_path: Path) -> None:
    assert git_branch(repo(tmp_path / "r", b"ref: refs/heads/" + b"x" * 1006 + b"\n")) is None


def test_name_of_exactly_200_characters_is_kept(tmp_path: Path) -> None:
    assert git_branch(repo(tmp_path / "r", "ref: refs/heads/" + "n" * 200 + "\n")) == "n" * 200
    assert git_branch(repo(tmp_path / "r2", "ref: refs/heads/" + "n" * 201 + "\n")) is None


def test_name_with_a_dotdot_segment_gives_none(tmp_path: Path) -> None:
    assert git_branch(repo(tmp_path / "r", "ref: refs/heads/feat/../main\n")) is None


def test_name_with_a_slash_at_the_end_gives_none(tmp_path: Path) -> None:
    assert git_branch(repo(tmp_path / "r", "ref: refs/heads/feat/\n")) is None


def test_head_that_is_a_folder_gives_none(tmp_path: Path) -> None:
    (tmp_path / "r" / ".git").mkdir(parents=True)
    (tmp_path / "r" / ".git" / "HEAD").mkdir()
    assert git_branch(tmp_path / "r") is None


def test_missing_head_file_gives_none(tmp_path: Path) -> None:
    (tmp_path / "r" / ".git").mkdir(parents=True)
    assert git_branch(tmp_path / "r") is None


def test_dot_git_file_with_a_relative_pointer_is_read(tmp_path: Path) -> None:
    real = repo(tmp_path / "main", "ref: refs/heads/main\n")
    (tmp_path / "w").mkdir()
    (tmp_path / "w" / ".git").write_text("gitdir: ../main/.git\n")
    assert git_branch(tmp_path / "w") == "main"


def test_dot_git_file_pointing_at_a_link_gives_none(tmp_path: Path) -> None:
    real = repo(tmp_path / "main", "ref: refs/heads/main\n")
    (tmp_path / "link").symlink_to(real / ".git", target_is_directory=True)
    (tmp_path / "w").mkdir()
    (tmp_path / "w" / ".git").write_text(f"gitdir: {tmp_path / 'link'}\n")  # the pointer names a link, not a folder
    assert git_branch(tmp_path / "w") is None


def test_dot_git_file_with_a_multiline_pointer_gives_none(tmp_path: Path) -> None:
    real = repo(tmp_path / "main", "ref: refs/heads/main\n")
    (tmp_path / "w").mkdir()
    (tmp_path / "w" / ".git").write_text(f"gitdir: {real / '.git'}\nextra\n")
    assert git_branch(tmp_path / "w") is None