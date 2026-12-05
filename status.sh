#!/usr/bin/env bash
# One look at the whole setup: is it up, how full is the context, is memory OK.
HERE="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8123}"; STORE_PORT="${STORE_PORT:-8124}"
check() { curl -sf -m3 "$2" >/dev/null && echo "up    $1" || echo "DOWN  $1 ($2)"; }
check "llama-server" "http://127.0.0.1:$PORT/health"
check "chat store  " "http://127.0.0.1:$STORE_PORT/health"
curl -sf -m3 "http://127.0.0.1:$PORT/slots" 2>/dev/null | python3 -c "
import sys,json
for s in json.load(sys.stdin):
    print('slot %d: window %d tokens, %s' % (s['id'], s['n_ctx'], 'busy' if s['is_processing'] else 'idle'))" 2>/dev/null
echo "--- memory"
bash "$HERE/scripts/memory.sh"
echo "--- chats"
curl -sf -m3 "http://127.0.0.1:$STORE_PORT/api/conversations" 2>/dev/null | python3 -c "
import sys,json; print(len(json.load(sys.stdin)), 'conversations stored')" 2>/dev/null
