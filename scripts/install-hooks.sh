#!/usr/bin/env bash
# Turn on the repo's pre-commit hook (C-59): git then reads hooks from .githooks/ instead of .git/hooks/.
# The hook runs the UI hook too, so the older ui/apps/chat/scripts/git-hooks/install.sh is not needed any more.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
chmod +x .githooks/pre-commit
git config core.hooksPath .githooks
echo "pre-commit hook on (git config core.hooksPath .githooks). Turn it off with: git config --unset core.hooksPath"
