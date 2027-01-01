#!/usr/bin/env bash
# Start everything for the chat app: the chat store (SQLite) and llama-server serving the UI.
#   ./run.sh                     ALL tools: read_file, file_glob_search, grep_search, get_info,
#                                write_file, edit_file (llama-server serves these six, on THIS machine),
#                                plus the shell, which the chat app runs through the chat store's fence
#                                (POST /api/shell/run), not through llama-server. With TOOLS_RUNTIME=docker:*
#                                llama-server keeps its own shell: it runs inside the container.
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

# Margin's data folder is ~/.margin (it was ~/.llama-ui-lab). The one rule lives in store/src/chatstore/datadir.py: it moves
# the old folder once (never while a store runs, never deleting anything, leaving a link at the old name) and says what it did.
# Another port or ONLY=model never moves it: a test instance must not touch the real folder.
DATADIR_PY="$HERE/store/src/chatstore/datadir.py"
# The Python that runs the store (and datadir.py): MARGIN_PYTHON, else the one inside the packaged app
# ($MARGIN_RUNTIME/python, set by the desktop app; a clean Mac has none of its own), else python3 and uv as before.
# BUNDLED_PY stays empty for everyone who runs from a clone: they keep python3 + uv exactly as today.
BUNDLED_PY=""
if [ -n "${MARGIN_PYTHON:-}" ] && [ -x "$MARGIN_PYTHON" ]; then BUNDLED_PY="$MARGIN_PYTHON"
elif [ -n "${MARGIN_RUNTIME:-}" ] && [ -x "$MARGIN_RUNTIME/python/bin/python3" ]; then BUNDLED_PY="$MARGIN_RUNTIME/python/bin/python3"; fi
# C-313: the bundled Python must not write __pycache__ into the signed app: that changes the bundle and `codesign --verify --deep --strict` fails.
# Set for every call of it (datadir.py, the store, the llama-server profile and what they start). Not set for a Python of your own.
[ -z "$BUNDLED_PY" ] || export PYTHONDONTWRITEBYTECODE=1
PY="${BUNDLED_PY:-python3}"
if [ "${STORE_PORT:-8124}" = "8124" ] && [ "${ONLY:-}" != "model" ] && [ -z "${MARGIN_DATA_DIR:-}" ]; then
  "$PY" -s "$DATADIR_PY" --store-port "${STORE_PORT:-8124}" >&2 || true
fi
DATA_DIR="$("$PY" -s "$DATADIR_PY" --print)"

# A model file NAME (MODEL_FILE, SUMMARY_FILE): letters, digits, _ . - only, no slash, no "..", not starting with a dot or dash, ending in .gguf (any letter case, like the store and the desktop app).
file_name_ok() { [[ "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*\.[gG][gG][uU][fF]$ ]] && [[ "$1" != *..* ]] && [ "${#1}" -le 200 ]; }
# The file a chain of links ends at, "" if it does not end at a regular file (a dangling link, a folder).
link_end() {
  local f="$1" t n=0
  while [ -L "$f" ]; do
    n=$((n + 1)); [ "$n" -le 10 ] || return 0
    t="$(readlink "$f")"; case "$t" in /*) f="$t" ;; *) f="$(dirname "$f")/$t" ;; esac
  done
  [ -f "$f" ] && printf '%s' "$f"
  return 0
}

# Settings saved from the desktop app's control panel (Home > Systems > Chat model > Configure):
# ~/.margin/server.env, one KEY=value per line. Read as data, never run: only these keys and plain values.
# A variable set in the environment wins over the file.
SERVER_ENV="${SERVER_ENV:-$DATA_DIR/server.env}"
# Before the file is read, ask the store (store/src/chatstore/models_migrate.py, docs/plans/change-model.md 3.5) whether this model's drafter and vision file are BOUND to it
# (recorded in models.json and server.env) or must still be searched for beside it. An install from before models.json gets its drafter recorded here, once.
# The answer is the word "bound" on stdout; anything else, or any failure, keeps the old search, so a drafter that used to be found is never lost.
BOUND_ANSWER=""
if [ "${ONLY:-}" != "store" ]; then
  BOUND_ANSWER="$(env PYTHONPATH="$HERE/store/src" PYTHONDONTWRITEBYTECODE=1 SERVER_ENV="$SERVER_ENV" "$PY" -s -m chatstore.models_migrate "$DATA_DIR" 2>&2 || true)"
fi
REFUSED_NAME=""  # a MODEL_FILE value the name check refused (kept so the model search below can skip it too)
BOUND=0           # 1 when the model came from MODEL_FILE: then its drafter and vision files come only from MTP_FILE and MMPROJ_FILE (no blind search)
MODEL_SOURCE=""   # bound (MODEL_FILE) | env (MODEL) | legacy (the old LM Studio path) | search
if [ -f "$SERVER_ENV" ]; then
  while IFS='=' read -r key value || [ -n "$key" ]; do  # `|| [ -n "$key" ]`: the last line counts even without a final newline
    case "$key" in
      CONTEXT|CACHE_TYPE|GPU_LAYERS|PARALLEL|FLASH_ATTN|DRAFTER|SUMMARIZER|SUMMARY_IDLE|IDLE_SLEEP|UBATCH|DRAFT_N|CACHE_RAM|CHECKPOINT_STEP)
        [[ "$value" =~ ^[A-Za-z0-9_.]+$ ]] || continue
        [ -n "${!key:-}" ] || export "$key=$value" ;;
      # The file names the chat store writes after a download or a model change (store/src/chatstore/firstrun_state.py, model_env.py): a plain name only, never a path.
      # MTP_FILE and MMPROJ_FILE are the drafter and vision files BOUND to MODEL_FILE (docs/plans/change-model.md 3.3).
      MODEL_FILE|SUMMARY_FILE|EMBEDDING_FILE|MTP_FILE|MMPROJ_FILE)
        if ! file_name_ok "$value"; then [ "$key" != MODEL_FILE ] || [ -n "$REFUSED_NAME" ] || REFUSED_NAME="$value"; continue; fi
        [ -n "${!key:-}" ] || export "$key=$value" ;;
    esac
  done < "$SERVER_ENV"
fi

# llama-server: the one you point at, else your own build in ~/.local/share/llama.cpp/bin (newer than Homebrew's: it knows
# newer models, e.g. "unknown pre-tokenizer type 'qwen4'" with Homebrew's build), else the PATH (Homebrew).
# 2026-12-08: the app's Restart button used Homebrew's older build, which cannot load the maintainer's model.
if [ -z "${LLAMA_SERVER:-}" ]; then
  OWN_BUILD="$HOME/.local/share/llama.cpp/bin/llama-server"
  if [ -x "$OWN_BUILD" ]; then LLAMA_SERVER="$OWN_BUILD"; else LLAMA_SERVER="$(command -v llama-server || true)"; fi
  # Last choice: the build inside the packaged app. Never preferred over one the user installed or built himself.
  if [ -z "$LLAMA_SERVER" ] && [ -n "${MARGIN_RUNTIME:-}" ] && [ -x "$MARGIN_RUNTIME/llama/llama-server" ]; then LLAMA_SERVER="$MARGIN_RUNTIME/llama/llama-server"; fi
  [ -n "$LLAMA_SERVER" ] || LLAMA_SERVER="$OWN_BUILD"
fi
# The chat model: MODEL if set, else the first .gguf (not a vision or drafter file, first shard only) under MODELS.
# MODELS defaults to ~/.margin/models, then ~/.lmstudio/models.
# (A model that was already set up in LM Studio's folder under its old default name is still preferred.)
# True for a regular file (after following links) that starts with the four GGUF magic bytes.
is_gguf_file() { [ -f "$1" ] && [ "$(head -c 4 "$1" 2>/dev/null)" = "GGUF" ]; }
# MODEL_FILE (set by the first-run download or "a model file I already have"): a name that run.sh finds only inside $DATA_DIR/models. That entry may be a link
# (the person's own file is linked, not copied), but only one that ends at a regular .gguf file; anything else is ignored and the search below runs as before.
[ -z "${MODEL:-}" ] || MODEL_SOURCE=env
if [ -z "${MODEL:-}" ] && [ -n "${MODEL_FILE:-}" ] && file_name_ok "$MODEL_FILE"; then
  picked="$DATA_DIR/models/$MODEL_FILE"
  end="$(link_end "$picked")"
  case "$end" in *.[gG][gG][uU][fF]) if is_gguf_file "$picked"; then MODEL="$picked"; if [ "$BOUND_ANSWER" = "bound" ]; then BOUND=1; MODEL_SOURCE=bound; else MODEL_SOURCE=search; fi; else echo "MODEL_FILE=$MODEL_FILE is not a GGUF model file: ignored" >&2; fi ;; *) echo "MODEL_FILE=$MODEL_FILE is not a model file inside the models folder: ignored" >&2 ;; esac
fi
# What the name check refused must not come back through the search below (a link to /etc/passwd named a.gguf is still "a .gguf" to find).
REFUSED_MODEL=""
if [ -z "${MODEL:-}" ] && [ -n "${MODEL_FILE:-}${REFUSED_NAME}" ]; then REFUSED_MODEL="$DATA_DIR/models/${MODEL_FILE:-$REFUSED_NAME}"; fi
LEGACY_MODEL="$HOME/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf"
if [ -z "${MODEL:-}" ] && [ -z "${MODELS:-}" ] && [ -e "$LEGACY_MODEL" ]; then MODEL="$LEGACY_MODEL"; MODEL_SOURCE=legacy; fi
if [ -z "${MODEL:-}" ]; then
  # the same folders, in the same order, as the desktop app's first-run check (desktop/lib.js modelDirs)
  model_dirs=()
  [ -n "${MODELS:-}" ] && model_dirs+=("$MODELS")
  model_dirs+=("$DATA_DIR/models" "$HOME/.lmstudio/models" "$HOME/.cache/llama.cpp" "$HOME/Library/Caches/llama.cpp")
  for d in "${model_dirs[@]}"; do
    [ -d "$d" ] || continue
    MODEL=""
    while IFS= read -r candidate; do
      [ "$candidate" = "$REFUSED_MODEL" ] && continue
      [[ "${candidate##*/}" =~ -0*([2-9]|[1-9][0-9]+)-[oO][fF]-[0-9]+\.[gG][gG][uU][fF]$ ]] && continue  # a shard after the first (same rule as the desktop check, desktop/lib.js, and the store, firstrun_state.py _SHARD)
      is_gguf_file "$candidate" || continue
      MODEL="$candidate"; break
    done < <(find -L "$d" -maxdepth 5 -iname '*.gguf' ! -iname 'mmproj*' ! -iname 'mtp*' ! -iname '*-draft*' 2>/dev/null | LC_ALL=C sort)
    if [ -n "$MODEL" ]; then MODEL_SOURCE=search; echo "model: using $MODEL (set MODEL=/path/to/file.gguf to choose another)" >&2; break; fi
  done
  MODEL="${MODEL:-${MODELS:-$DATA_DIR/models}/model.gguf}"
fi
MODELS="${MODELS:-$(dirname "$MODEL")}"
# Vision (MMPROJ) and the speed-up drafter (MTP) are optional.
# - The model came from MODEL_FILE: its drafter and vision files are the ones the store bound to it (MTP_FILE, MMPROJ_FILE), looked up only in
#   models/. A missing key means none (the drafter is off, images are off): a file that merely sits beside the model is never paired with it.
# - Any other model (MODEL, the legacy path, the search): used when a matching file sits next to the model, as before.
# MMPROJ and MTP set in the environment win in both cases.
MMPROJ_SOURCE=""; MTP_SOURCE=""
[ -z "${MMPROJ:-}" ] || MMPROJ_SOURCE=env
[ -z "${MTP:-}" ] || MTP_SOURCE=env
# The path of a bound file ("" when the key is unset or the file is not a real .gguf inside models/): the same checks as MODEL_FILE.
bound_file() {
  local name="$1" picked end
  [ -n "$name" ] && file_name_ok "$name" || return 0
  picked="$DATA_DIR/models/$name"
  end="$(link_end "$picked")"
  case "$end" in *.[gG][gG][uU][fF]) is_gguf_file "$picked" && printf '%s' "$picked" ;; esac
  return 0
}
if [ "$BOUND" = "1" ]; then
  if [ -z "${MMPROJ:-}" ]; then MMPROJ="$(bound_file "${MMPROJ_FILE:-}")"; [ -z "$MMPROJ" ] || MMPROJ_SOURCE=bound; fi
  if [ -z "${MTP:-}" ]; then MTP="$(bound_file "${MTP_FILE:-}")"; [ -z "$MTP" ] || MTP_SOURCE=bound; fi
else
  if [ -z "${MMPROJ:-}" ]; then MMPROJ="$(find "$MODELS" -maxdepth 1 -iname 'mmproj*.gguf' 2>/dev/null | LC_ALL=C sort | head -n 1 || true)"; [ -z "$MMPROJ" ] || MMPROJ_SOURCE=search; fi
  if [ -z "${MTP:-}" ]; then MTP="$(find "$MODELS" -maxdepth 1 -iname 'mtp*.gguf' 2>/dev/null | LC_ALL=C sort | head -n 1 || true)"; [ -z "$MTP" ] || MTP_SOURCE=search; fi
fi
# A small model writes compaction summaries. The chat store loads it only when a summary is needed
# and unloads it SUMMARY_IDLE seconds later, so it takes no memory the rest of the time.
# SUMMARIZER=0 turns it off (summaries then use the main model).
# SUMMARY_FILE (the first-run download): a real file (not a link) inside $DATA_DIR/models-summary, a folder the chat-model search never looks in.
if [ -z "${SUMMARY_MODEL:-}" ] && [ -n "${SUMMARY_FILE:-}" ] && file_name_ok "$SUMMARY_FILE" && [ -f "$DATA_DIR/models-summary/$SUMMARY_FILE" ] && [ ! -L "$DATA_DIR/models-summary/$SUMMARY_FILE" ]; then
  SUMMARY_MODEL="$DATA_DIR/models-summary/$SUMMARY_FILE"
fi
SUMMARY_MODEL="${SUMMARY_MODEL:-$HOME/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf}"
SUMMARY_IDLE="${SUMMARY_IDLE:-120}"
# The small model that searches by meaning too (C-445, hybrid search; the Settings switch and the download are a later slice). The chat store starts it only when hybrid search is on and a
# search or the indexer needs it (CPU only), and stops it EMBEDDING_IDLE seconds later. EMBEDDING_MODEL names a file; EMBEDDING_FILE a plain name inside $DATA_DIR/models-embedding. No file: no argument.
if [ -z "${EMBEDDING_MODEL:-}" ] && [ -n "${EMBEDDING_FILE:-}" ] && file_name_ok "$EMBEDDING_FILE" && [ -f "$DATA_DIR/models-embedding/$EMBEDDING_FILE" ] && [ ! -L "$DATA_DIR/models-embedding/$EMBEDDING_FILE" ]; then
  EMBEDDING_MODEL="$DATA_DIR/models-embedding/$EMBEDDING_FILE"
fi
EMBEDDING_IDLE="${EMBEDDING_IDLE:-600}"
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
# Measured on this model (docs/PERFORMANCE.md "Model settings"): a bigger batch reads the prompt 15% faster,
# a drafter that guesses 2 tokens ahead (not 3) writes 19% faster and wastes 40% fewer guesses.
UBATCH="${UBATCH:-2048}"            # prompt tokens read per step (-b and -ub): 512 / 1024 / 2048
DRAFT_N="${DRAFT_N:-2}"             # tokens the drafter guesses ahead: 1 to 4
# Qwen4 can only rewind to a saved checkpoint, so a middle edit re-reads from the last one: every 2048 tokens
# re-reads 2.4x less than the default. The host cache keeps each chat's state so a job or a title in between
# does not make the next turn re-read everything (turn 2: 0.55 s with it, 11.4 s with --cache-ram 0).
CACHE_RAM="${CACHE_RAM:-8192}"      # MiB of RAM the server keeps chat states in (0 = off)
CHECKPOINT_STEP="${CHECKPOINT_STEP:-2048}"  # tokens between checkpoints
# The chat model is unloaded after this many seconds without a request and loaded again by the next one (0 = stays loaded).
IDLE_SLEEP="${IDLE_SLEEP:-600}"
PORT="${PORT:-8123}"
STORE_PORT="${STORE_PORT:-8124}"
TOOLS="${TOOLS:-all}"
ONLY="${ONLY:-}"
case "$ONLY" in ""|store|model) ;; *) echo "ONLY is store or model" >&2; exit 1 ;; esac
TOOLS_RUNTIME="${TOOLS_RUNTIME:-}"
UV_RUN=(uv run -q)  # the one place that runs the store's Python through uv (the store itself and the llama-server profile)
DIST="$HERE/ui/apps/chat/dist"

# ONLY=store (the background watcher starts it this way at login) needs none of the model, the vision file or the built page.
if [ "$ONLY" != "store" ]; then
[ -x "$LLAMA_SERVER" ] || { echo "llama-server not found. Install it (brew install llama.cpp) or set LLAMA_SERVER. See docs/INSTALL.md" >&2; exit 1; }
[ -e "$MODEL" ] || { echo "no model found. Put a .gguf file in ~/.margin/models or set MODEL. See docs/INSTALL.md" >&2; exit 1; }
[ -n "$MMPROJ" ] && [ -e "$MMPROJ" ] || { MMPROJ=""; MMPROJ_SOURCE=""; if [ "$BOUND" = "1" ]; then echo "this model has no vision file: images are off" >&2; else echo "no vision file (mmproj*.gguf) next to the model: images are off" >&2; fi; }
[ -n "$MTP" ] && [ -e "$MTP" ] || { MTP=""; MTP_SOURCE=""; DRAFTER=off; }
fi
[ -n "$BUNDLED_PY" ] || command -v uv >/dev/null 2>&1 || { echo "uv not found. Install it (brew install uv). See docs/INSTALL.md" >&2; exit 1; }
[ "$ONLY" = "store" ] || [ -d "$DIST" ] || { echo "UI not built. Run: (cd ui/apps/chat && npm ci && npm run build)" >&2; exit 1; }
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
  # The host shell is not served by llama-server: the app runs it through the store's fence (C-166 S7).
  # In a container runtime (TOOLS_RUNTIME=docker:*) the shell runs INSIDE the container, so llama-server keeps serving it.
  all)
    if [ -n "$TOOLS_RUNTIME" ]; then tool_args=(--tools all)
    else tool_args=(--tools read_file,file_glob_search,grep_search,get_info,write_file,edit_file); fi ;;
  *)
    custom="$TOOLS"
    if [ -z "$TOOLS_RUNTIME" ]; then  # a custom list never serves the unfenced host shell
      custom="$(printf '%s' "$TOOLS" | tr ',' '\n' | { grep -vxE 'exec_shell_command|background_task' || true; } | paste -sd, -)"
      [ "$custom" != "$TOOLS" ] && echo "note: llama-server does not serve exec_shell_command or background_task on this Mac; the app runs the shell through its fence." >&2
    fi
    [ -n "$custom" ] && tool_args=(--tools "$custom") ;;
esac
[ -n "$TOOLS_RUNTIME" ] && [ "$TOOLS" != "none" ] && tool_args+=(--tools-runtime "$TOOLS_RUNTIME")

# Keep a copy of what both servers print, so an error can be looked at after the fact (./logs.sh follows them).
LOGDIR="$DATA_DIR/logs"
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
embedding_args=()
if [ -n "${EMBEDDING_MODEL:-}" ] && [ -f "$EMBEDDING_MODEL" ]; then
  embedding_args=(--embedding-model "$EMBEDDING_MODEL" --embedding-idle "$EMBEDDING_IDLE")
  [ "$SUMMARIZER" = "1" ] || embedding_args+=(--llama-server "$LLAMA_SERVER")  # the summary arguments already carry it
fi

# Inside the packaged app the folder is not ours to write in (it is signed, and may be read-only):
# the store's Python environment goes to ~/.margin/venv instead.
[ -f "$HERE/PACKAGED" ] && export UV_PROJECT_ENVIRONMENT="$DATA_DIR/venv"

if [ "$ONLY" != "model" ]; then
# With the bundled Python the store runs straight from its source (it needs no packages, so no environment is built);
# otherwise uv runs it as before.
if [ -n "$BUNDLED_PY" ]; then
  store_cmd=(env PYTHONPATH="$HERE/store/src" PYTHONDONTWRITEBYTECODE=1 "$BUNDLED_PY" -s -c "from chatstore.server import main; main()")
else
  store_cmd=("${UV_RUN[@]}" chatstore)
fi
(cd "$HERE/store" && exec "${store_cmd[@]}" --port "$STORE_PORT" ${summary_args[@]+"${summary_args[@]}"} ${embedding_args[@]+"${embedding_args[@]}"} \
  --allow-origin "http://127.0.0.1:$PORT" --allow-origin "http://localhost:$PORT" ${STORE_EXTRA_ARGS:-}) > >(tee -a "$LOGDIR/store.log") 2>&1 &
pids+=($!)
fi

if [ "$ONLY" != "store" ]; then
# C-166 layer 2 (docs/plans/shell-fence.md S8): llama-server's own tools (write_file, edit_file, exec_shell_command) run as you and POST /tools on this
# port has no guard, so the server itself starts inside a sandbox profile: no writes to ~/.margin except the names the file tools may write, none to
# Margin's code (this whole folder, the page the server serves included), the login and key files, the launch-agent folders or the llama.cpp install,
# and no reads of the database, settings or schedule. A server that cannot be wrapped (no sandbox-exec, or the profile could not be built) starts as
# before, with one line saying why. This never blocks startup.
real_dir() {  # the folder a command really lives in, a link to it followed
  local f="$1" t; while [ -L "$f" ]; do t="$(readlink "$f")"; case "$t" in /*) f="$t" ;; *) f="$(dirname "$f")/$t" ;; esac; done
  (cd "$(dirname "$f")" 2>/dev/null && pwd -P)
}
wrap_cmd=()
if [ ! -x /usr/bin/sandbox-exec ]; then
  echo "llama-server wrap: off (sandbox-exec not found)" >&2
else
  # the binary by its own name (a link stays a link), and the folder it really lives in with the libraries it loads (Homebrew: the version folder above bin)
  wrap_real="$(real_dir "$LLAMA_SERVER")"
  case "$wrap_real" in */Cellar/*/*/bin) wrap_real="$(dirname "$wrap_real")" ;; esac
  # the only places llama-server may write besides its temp folders and the chat folders: the slot-save folder, and the project folders the store knows now
  # (llama_projects.py: the open folder, the recent ones, those attached to a workspace, and MARGIN_WRITABLE_DIRS, plus the git worktrees of each)
  mkdir -p "$HOME/.cache/llama-slots" 2>/dev/null || true
  wrap_args=(--print --data-dir "$DATA_DIR" --alias "$HOME/.llama-ui-lab" --home "$HOME" --code-dir "$HERE" --code-dir "$LLAMA_SERVER" --allow-dir "$HOME/.cache/llama-slots")
  # "This is my own Mac" (C-422): the switches are read from the settings file now, so a change reaches llama-server when it restarts; Margin's own ports stay refused
  wrap_args+=(--own-mac-prefs "$DATA_DIR/prefs.json" --margin-port "$PORT" --margin-port "$STORE_PORT")
  case "${TOOLS_RUNTIME:-}" in docker:*) wrap_args+=(--docker-runtime) ;; esac  # only then may the sockets switch open a socket for llama-server
  [ -n "$wrap_real" ] && wrap_args+=(--code-dir "$wrap_real")
  # Homebrew (C-268): the version folder is not all of it. bin/ holds the link run.sh follows (a swapped link would make the next start run unwrapped), and the
  # server loads libraries from opt/<name>/lib, which links into Cellar. Each of those folders is read-only too.
  case "$wrap_real" in
    */Cellar/*/*)
      brew_prefix="${wrap_real%%/Cellar/*}"
      [ -d "$brew_prefix/bin" ] && wrap_args+=(--code-dir "$(cd "$brew_prefix/bin" && pwd -P)")
      while IFS= read -r lib; do
        [ -n "$lib" ] && lib_dir="$(cd "$(dirname "$lib")/.." 2>/dev/null && pwd -P)" && [ -n "$lib_dir" ] && wrap_args+=(--code-dir "$lib_dir")
      done < <(otool -L "$LLAMA_SERVER" 2>/dev/null | awk -v p="$brew_prefix/opt/" 'index($1, p) == 1 { print $1 }')
      ;;
  esac
  # a git worktree keeps its config and hooks in the main repository's .git, outside this folder: `core.hooksPath` or a hook written there runs the next time
  # anyone commits, so all of it is read-only (C-268). The profile also refuses any `.git/config` and `.git/hooks`, wherever they are.
  git_common="$(git -C "$HERE" rev-parse --git-common-dir 2>/dev/null || true)"
  case "$git_common" in /*) ;; ?*) git_common="$HERE/$git_common" ;; esac
  if [ -n "$git_common" ] && [ -d "$git_common" ]; then
    git_real="$(cd "$git_common" && pwd -P)"
    case "$git_real" in "$(cd "$HERE" && pwd -P)"/*) ;; *) wrap_args+=(--code-dir "$git_real") ;; esac  # inside this folder it is protected already
  fi
  # the programs this script starts next: the folder each is found in AND the folder it really lives in are read-only, or a swapped file there makes the next
  # start run unwrapped. (Writes are refused everywhere except temp, devices and the named project folders; this is a second line for the folders these programs live in.)
  for prog in "$PY" uv git node npm; do
    prog_path="$(command -v "$prog" 2>/dev/null || true)"
    [ -n "$prog_path" ] || continue
    for prog_dir in "$(dirname "$prog_path")" "$(real_dir "$prog_path")"; do
      [ -n "$prog_dir" ] && [ "$prog_dir" != "$HOME" ] && [ "$prog_dir" != / ] && wrap_args+=(--code-dir "$prog_dir")
    done
  done
  wrap_err="$(mktemp 2>/dev/null || echo /dev/null)"
  if [ -n "$BUNDLED_PY" ]; then
    wrap_profile="$(env PYTHONPATH="$HERE/store/src" PYTHONDONTWRITEBYTECODE=1 "$BUNDLED_PY" -s -m chatstore.llama_profile "${wrap_args[@]}" 2>"$wrap_err")" || wrap_profile=""
  else
    wrap_profile="$(cd "$HERE/store" && "${UV_RUN[@]}" python -m chatstore.llama_profile "${wrap_args[@]}" 2>"$wrap_err")" || wrap_profile=""
  fi
  if [ "${wrap_profile#"(version 1)"}" != "$wrap_profile" ]; then  # a profile, not an empty answer or some other text: sandbox-exec would refuse it and the server would not start
    wrap_cmd=(/usr/bin/sandbox-exec -p "$wrap_profile")
  else
    echo "llama-server wrap: off (the profile could not be built: $(head -c 200 "$wrap_err" 2>/dev/null | tr '\n' ' '))" >&2
  fi
  [ "$wrap_err" = /dev/null ] || rm -f "$wrap_err"
fi
spec_args=()
[ "$DRAFTER" = "on" ] && [ -n "$MTP" ] && spec_args=(--spec-type draft-mtp --spec-draft-model "$MTP" --spec-draft-n-max "$DRAFT_N")
mm_args=()
[ -n "$MMPROJ" ] && mm_args=(--mmproj "$MMPROJ")
# What is really being loaded, for the store (models.json "found", Models page): the files in the arguments below and where each came from. Written whole, then moved
# into place; it never stops the start. The store reads this file and never guesses from a port.
json_str() { local v="${1//\\/\\\\}"; v="${v//\"/\\\"}"; printf '"%s"' "$v"; }
json_or_null() { if [ -n "$1" ]; then json_str "$1"; else printf 'null'; fi; }
{
  printf '{"model": %s, "modelSource": %s, "drafter": %s, "drafterSource": %s, "vision": %s, "visionSource": %s}\n' \
    "$(json_str "$MODEL")" "$(json_str "$MODEL_SOURCE")" \
    "$([ "$DRAFTER" = "on" ] && json_or_null "$MTP" || printf null)" "$(json_or_null "$([ "$DRAFTER" = "on" ] && [ -n "$MTP" ] && printf '%s' "$MTP_SOURCE")")" \
    "$(json_or_null "$MMPROJ")" "$(json_or_null "$MMPROJ_SOURCE")" > "$DATA_DIR/.active-model.json.$$" \
    && mv -f "$DATA_DIR/.active-model.json.$$" "$DATA_DIR/active-model.json"
} 2>/dev/null || rm -f "$DATA_DIR/.active-model.json.$$" 2>/dev/null || true
# --metrics lets the app see what the model does without restarting its idle timer. An older llama-server has no sleep: ask it first, inside the same wrap.
sleep_args=()
if [ "$IDLE_SLEEP" -gt 0 ] 2>/dev/null; then
  case "$(${wrap_cmd[@]+"${wrap_cmd[@]}"} "$LLAMA_SERVER" --help 2>&1 </dev/null || true)" in
    *--sleep-idle-seconds*) sleep_args=(--sleep-idle-seconds "$IDLE_SLEEP") ;;
    *) echo "this llama-server cannot unload an idle model: it stays loaded" >&2 ;;
  esac
fi
${wrap_cmd[@]+"${wrap_cmd[@]}"} "$LLAMA_SERVER" -m "$MODEL" ${mm_args[@]+"${mm_args[@]}"} \
  ${spec_args[@]+"${spec_args[@]}"} \
  -ngl "$GPU_LAYERS" -c "$CONTEXT" -np "$PARALLEL" -fa "$FLASH_ATTN" --cache-type-k "$CACHE_TYPE" --cache-type-v "$CACHE_TYPE" \
  -b "$UBATCH" -ub "$UBATCH" --cache-ram "$CACHE_RAM" -cms "$CHECKPOINT_STEP" \
  --no-reasoning-preserve --metrics ${sleep_args[@]+"${sleep_args[@]}"} --slot-save-path "$HOME/.cache/llama-slots" \
  --path "$DIST" --port "$PORT" ${tool_args[@]+"${tool_args[@]}"} > >(tee -a "$LOGDIR/llama-server.log") 2>&1 &
pids+=($!)
fi

echo "chat app:   http://127.0.0.1:$PORT   (loading the model takes a few minutes)"
echo "chat store: http://127.0.0.1:$STORE_PORT   database: $DATA_DIR/chats.db"
echo "logs:       ./logs.sh follows $DATA_DIR/logs (errors and what the app did)"
echo "tools:      $TOOLS${TOOLS_RUNTIME:+ (in $TOOLS_RUNTIME)}"
[ "$TOOLS" = "all" ] && echo "            the model can write files here and run shell commands inside the fence; the UI asks first"
[ "$SUMMARIZER" = "1" ] && echo "summaries:  small model, loaded when needed, unloaded after ${SUMMARY_IDLE}s idle" || echo "summaries:  main model"
wait
