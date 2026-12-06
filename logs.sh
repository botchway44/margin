#!/usr/bin/env bash
# Follow what is happening while the app runs: errors from llama-server and the store, and what the chat app
# reports (refused requests, compactions, blocked tool calls, stopped loops).
#   ./logs.sh            follow (a quiet view)      ./logs.sh --all        follow everything
#   ./logs.sh --last 50  the last 50 lines, then exit
exec python3 "$(cd "$(dirname "$0")" && pwd)/scripts/logs.py" "$@"
