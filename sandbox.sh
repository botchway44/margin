#!/usr/bin/env bash
# Control the model's sandbox machine (needs the store running, i.e. ./run.sh, and OrbStack).
#   ./sandbox.sh status              is it up, which mode, what the proxy refused lately
#   ./sandbox.sh mode open           any public website (the default); your Mac and network stay refused
#   ./sandbox.sh mode allowlist      only package sites (pypi, npm, github, debian, ...)
#   ./sandbox.sh reset               throw the machine away; a fresh one starts on next use (/work stays)
#   ./sandbox.sh files               open the shared folder (/work) in Finder
STORE="${STORE_URL:-http://127.0.0.1:8124}"
post() { curl -s -X POST "$STORE/api/sandbox/$1" -H 'content-type: application/json' -d "$2"; echo; }
case "${1:-status}" in
  status) curl -s "$STORE/api/sandbox" | python3 -m json.tool ;;
  mode)   post mode "{\"mode\": \"${2:?open or allowlist}\"}" ;;
  reset)  post reset '{}' ;;
  files)  open "$(python3 "$(cd "$(dirname "$0")" && pwd)/store/src/chatstore/datadir.py" --print)/sandbox/work" ;;
  *) sed -n 2,9p "$0" ;;
esac
