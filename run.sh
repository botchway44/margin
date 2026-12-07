#!/usr/bin/env bash
# Start everything for the chat app: the chat store (SQLite) and llama-server serving the UI.
#   ./run.sh                     ALL 8 tools: read_file, file_glob_search, grep_search, get_info,
#                                write_file, edit_file, exec_shell_command, background_task
#                                (they run on THIS machine)
#   TOOLS=readonly ./run.sh      only the four that cannot change anything
#   TOOLS=none ./run.sh          no tools
#   TOOLS_RUNTIME=docker:ubuntu ./run.sh   run the tools inside a container instead of on this Mac
#   ONLY=store ./run.sh          start just the chat store (ONLY=model: just llama-server); the desktop
#                                app's control panel uses this to start or restart one part
#   STORE_EXTRA_ARGS="--schedule-dir /tmp/x --prefs-file /tmp/x/prefs.json"   more chatstore flags (tests)
#                                (then they see the container's files, not yours)
# The chat UI asks before running a tool until you choose "always allow" for it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/opt/node@24/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH"

# Settings saved from the desktop app's control panel (Home > Systems > Chat model > Configure):
# ~/.llama-ui-lab/server.env, one KEY=value per line. Read as data, never run: only these keys and plain values.
# A variable set in the environment wins over the file.
SERVER_ENV="${SERVER_ENV:-$HOME/.llama-ui-lab/server.env}"
if [ -f "$SERVER_ENV" ]; then
  while IFS='=' read -r key value; do
    case "$key" in
      CONTEXT|CACHE_TYPE|GPU_LAYERS|PARALLEL|FLASH_ATTN|DRAFTER|SUMMARIZER|SUMMARY_IDLE)
        [[ "$value" =~ ^[A-Za-z0-9_.]+$ ]] || continue
        [ -n "${!key:-}" ] || export "$key=$value" ;;
    esac
  done < "$SERVER_ENV"
fi

LLAMA_SERVER="${LLAMA_SERVER:-$HOME/.local/share/llama.cpp/bin/llama-server}"
MODELS="${MODELS:-$HOME/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF}"
MODEL="${MODEL:-$MODELS/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf}"
MMPROJ="${MMPROJ:-$MODELS/mmproj-Qwen4-35B-A3B-Q8_0.gguf}"      # vision
MTP="${MTP:-$MODELS/mtp-Qwen4-35B-A3B-Q4_0.gguf}"               # speculative-decoding drafter
# A small model writes compaction summaries. The chat store loads it only when a summary is needed
# and unloads it SUMMARY_IDLE seconds later, so it takes no memory the rest of the time.
# SUMMARIZER=0 turns it off (summaries then use the main model).
SUMMARY_MODEL="${SUMMARY_MODEL:-$HOME/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf}"
SUMMARY_IDLE="${SUMMARY_IDLE:-120}"
SUMMARIZER="${SUMMARIZER:-1}"
# The chat model's window in tokens. Qwen4 was trained for 1,048,576. Only 10 of its 40 layers keep a growing
# cache (about 11-21 KB per token at q8_0), so the cache itself is cheap: 65,536 is about 0.7-1.3 GB,
# 131,072 about 1.4-2.7 GB. The real costs are time (re-reading a long chat after a cache miss) and
# memory pressure on a Mac that is already swapping. Check ./status.sh after a restart before going higher:
#   CONTEXT=131072 ./run.sh
CONTEXT="${CONTEXT:-65536}"
CACHE_TYPE="${CACHE_TYPE:-q8_0}"     # the KV cache's number format: f16 (biggest, exact), q8_0, q4_0 (smallest)
GPU_LAYERS="${GPU_LAYERS:-99}"      # layers on the GPU (99 = all)
PARALLEL="${PARALLEL:-1}"           # slots: how many answers at once (each gets CONTEXT / PARALLEL)
FLASH_ATTN="${FLASH_ATTN:-on}"      # on / off
DRAFTER="${DRAFTER:-on}"            # the MTP speed-up drafter: on / off
PORT="${PORT:-8123}"
STORE_PORT="${STORE_PORT:-8124}"
TOOLS="${TOOLS:-all}"
ONLY="${ONLY:-}"
case "$ONLY" in ""|store|model) ;; *) echo "ONLY is store or model" >&2; exit 1 ;; esac
TOOLS_RUNTIME="${TOOLS_RUNTIME:-}"
DIST="$HERE/ui/apps/chat/dist"

for f in "$LLAMA_SERVER" "$MODEL" "$MMPROJ" "$MTP"; do
  [ -e "$f" ] || { echo "missing: $f" >&2; exit 1; }
done
[ -d "$DIST" ] || { echo "UI not built. Run: (cd ui/apps/chat && npm ci && npm run build)" >&2; exit 1; }
[ "$SUMMARIZER" = "1" ] && [ ! -e "$SUMMARY_MODEL" ] && { echo "no summary model at $SUMMARY_MODEL: summaries will use the main model" >&2; SUMMARIZER=0; }
check_ports=("$PORT" "$STORE_PORT")
[ "$ONLY" = "store" ] && check_ports=("$STORE_PORT")
[ "$ONLY" = "model" ] && check_ports=("$PORT")
for p in "${check_ports[@]}"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "port $p is already in use. Stop that first, or set PORT / STORE_PORT." >&2; exit 1
  fi
done

# Memory is what makes the model slow (a 45-minute reply happened with swap full). Warn, never block.
bash "$HERE/scripts/memory.sh" || echo "Continuing anyway. Expect slow replies until memory is freed." >&2

tool_args=()
case "$TOOLS" in
  none) ;;
  readonly) tool_args=(--tools read_file,file_glob_search,grep_search,get_info) ;;
  *) tool_args=(--tools "$TOOLS") ;;
esac
[ -n "$TOOLS_RUNTIME" ] && [ "$TOOLS" != "none" ] && tool_args+=(--tools-runtime "$TOOLS_RUNTIME")

# Keep a copy of what both servers print, so an error can be looked at after the fact (./logs.sh follows them).
LOGDIR="$HOME/.llama-ui-lab/logs"
mkdir -p "$LOGDIR"
# A new file when it passes 20 MB: the old one is kept once as .1 (llama-server is chatty).
for f in llama-server.log store.log; do
  if [ -f "$LOGDIR/$f" ] && [ "$(stat -f%z "$LOGDIR/$f" 2>/dev/null || echo 0)" -gt 20971520 ]; then mv "$LOGDIR/$f" "$LOGDIR/$f.1"; fi
done

pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

summary_args=()
if [ "$SUMMARIZER" = "1" ]; then
  summary_args=(--summary-model "$SUMMARY_MODEL" --llama-server "$LLAMA_SERVER" --summary-idle "$SUMMARY_IDLE")
fi

if [ "$ONLY" != "model" ]; then
(cd "$HERE/store" && exec uv run -q chatstore --port "$STORE_PORT" ${summary_args[@]+"${summary_args[@]}"} \
  --allow-origin "http://127.0.0.1:$PORT" --allow-origin "http://localhost:$PORT" ${STORE_EXTRA_ARGS:-}) > >(tee -a "$LOGDIR/store.log") 2>&1 &
pids+=($!)
fi

if [ "$ONLY" != "store" ]; then
spec_args=()
[ "$DRAFTER" = "on" ] && spec_args=(--spec-type draft-mtp --spec-draft-model "$MTP" --spec-draft-n-max 3)
"$LLAMA_SERVER" -m "$MODEL" --mmproj "$MMPROJ" \
  ${spec_args[@]+"${spec_args[@]}"} \
  -ngl "$GPU_LAYERS" -c "$CONTEXT" -np "$PARALLEL" -fa "$FLASH_ATTN" --cache-type-k "$CACHE_TYPE" --cache-type-v "$CACHE_TYPE" \
  --no-reasoning-preserve --slot-save-path "$HOME/.cache/llama-slots" \
  --path "$DIST" --port "$PORT" ${tool_args[@]+"${tool_args[@]}"} > >(tee -a "$LOGDIR/llama-server.log") 2>&1 &
pids+=($!)
fi

echo "chat app:   http://127.0.0.1:$PORT   (loading the model takes a few minutes)"
echo "chat store: http://127.0.0.1:$STORE_PORT   database: ~/.llama-ui-lab/chats.db"
echo "logs:       ./logs.sh follows ~/.llama-ui-lab/logs (errors and what the app did)"
echo "tools:      $TOOLS${TOOLS_RUNTIME:+ (in $TOOLS_RUNTIME)}"
[ "$TOOLS" = "all" ] && echo "            the model can write files and run shell commands here; the UI asks first"
[ "$SUMMARIZER" = "1" ] && echo "summaries:  small model, loaded when needed, unloaded after ${SUMMARY_IDLE}s idle" || echo "summaries:  main model"
wait
