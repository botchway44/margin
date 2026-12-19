"""The two groups of headless rules that name files inside a folder: the credentials of a home and the `.git` control files of a working folder (split from fence_headless.py)."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from pathlib import Path

SECRET_FOLDERS = (".ssh", ".aws", ".gnupg", ".config", ".docker", ".kube", "Library/Keychains")
SECRET_FILES = r"/(credentials[^/]*|config\.json|\.npmrc|\.netrc|\.pypirc|\.git-credentials)$"


def secret_rules(homes: Iterable[Path], q: Callable[[Path], str], *, keychains_only: bool = False) -> list[str]:
    """Credentials stay refused after every allow-back (a PATH entry such as `~/.config/bin` or `~/.cargo/bin` must not open them). With a `home-read` grant the owner has chosen
    to open the home, `~/.ssh` and the rest included; only the keychain folder stays refused, as macOS itself protects it."""
    out: list[str] = []
    for home in homes:
        if keychains_only:
            out += [f"(deny file-read* (subpath {q(home / 'Library/Keychains')}))", f"(deny file-write* (subpath {q(home / 'Library/Keychains')}))"]
            continue
        out += [f"(deny file-read* (subpath {q(home / name)}))" for name in SECRET_FOLDERS]
        out.append(f'(deny file-read* (require-all (subpath {q(home)}) (regex #"{SECRET_FILES}")))')
        out.append(f'(deny file-read* (require-all (subpath {q(home / ".cargo")}) (regex #".*\\.toml$")))')
    return out


def _re(path: Path, q: Callable[[Path], str]) -> str:
    """`path` as the literal start of a profile regex (it was accepted by `quote` first, so it holds no quote, backslash, bracket or control character)."""
    q(path)
    return re.sub(r"([.+*?\[\]{}^$|])", r"\\\1", str(path))


def git_rules(git: Path, q: Callable[[Path], str]) -> list[str]:
    """Everything under `<folder>/.git` is write-refused, then only what git writes in everyday use is allowed back, then the files git TRUSTS to name code to run are refused again, LAST
    (`config*`, `commondir`, `hooks`, `info`, `objects/info`, `modules`): a model that writes any of them plants code the owner's next plain `git status` would run outside every fence
    (`commondir` points git at another folder's config, `info/attributes` names filters, `objects/info/alternates` names another object store). A repo CREATED during a command is
    not covered until the next command (git init must work): harvest results with `git diff` or `git format-patch`."""
    root = _re(git, q)
    return [
        f"(deny file-write* (subpath {q(git)}))",
        f"(allow file-write* (subpath {q(git / 'objects')}) (subpath {q(git / 'refs')}) (subpath {q(git / 'logs')}))",
        f'(allow file-write* (regex #"^{root}/(index|HEAD|ORIG_HEAD|FETCH_HEAD|COMMIT_EDITMSG|packed-refs|MERGE_[A-Z_]+|[^/]+\\.lock)$"))',
        f'(allow file-write* (regex #"^{root}/(rebase-[a-z]+|sequencer)(/|$)"))',
        f'(deny file-write* (regex #"^{root}/config[^/]*$"))',
        f"(deny file-write* (literal {q(git / 'commondir')}))",
        f"(deny file-write* (subpath {q(git / 'hooks')}) (subpath {q(git / 'info')}) (subpath {q(git / 'objects' / 'info')}) (subpath {q(git / 'modules')}))",
        f"(deny file-write-unlink (literal {q(git)}))",
    ]


