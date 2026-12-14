#!/bin/bash
# A stand-in for run.sh in the model-switch tests: ONLY=model starts the fake llama-server on the model that server.env names (MODEL_FILE, MTP_FILE), after writing
# active-model.json the way the real run.sh does. Like the real one it keeps the server as a child and waits for it, so it ends when the server ends.
# Needs FAKE_DATA (the data folder), FAKE_PORT and FAKE_BIN (the folder with the fake llama-server) in the environment; FAKE_DIST (a built chat page) is served when set.
[ "${ONLY:-}" = "model" ] || exit 0
MODEL=""; MTP=""
if [ -f "$FAKE_DATA/server.env" ]; then
  while IFS='=' read -r key value || [ -n "$key" ]; do
    case "$key" in
      MODEL_FILE) [ -n "$MODEL" ] || MODEL="$value" ;;
      MTP_FILE) [ -n "$MTP" ] || MTP="$value" ;;
    esac
  done < "$FAKE_DATA/server.env"
fi
[ -n "$MODEL" ] || MODEL="$(ls "$FAKE_DATA/models" | head -n 1)"
if [ -n "$MTP" ]; then DRAFT="\"$FAKE_DATA/models/$MTP\""; else DRAFT=null; fi
printf '{"model": "%s", "drafter": %s, "vision": null}\n' "$FAKE_DATA/models/$MODEL" "$DRAFT" > "$FAKE_DATA/.active-model.json.$$" && mv -f "$FAKE_DATA/.active-model.json.$$" "$FAKE_DATA/active-model.json"
args=(--port "$FAKE_PORT" -m "$FAKE_DATA/models/$MODEL")
[ -z "$MTP" ] || args+=(--spec-draft-model "$FAKE_DATA/models/$MTP")
[ -z "${FAKE_DIST:-}" ] || args+=(--path "$FAKE_DIST")
mkdir -p "$FAKE_LOGDIR"
"$FAKE_BIN/llama-server" "${args[@]}" >> "$FAKE_LOGDIR/llama-server.log" 2>&1 &
child=$!
trap 'kill "$child" 2>/dev/null' TERM
wait "$child"
