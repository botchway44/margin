#!/bin/bash
# Throwaway llama-server on :8561 (override with BENCH_PORT), same build and flags as Margin's run.sh (no vision file), then measure, then stop by PID.
# usage: SPEC="..." docs/plans/gpu-offload-bench/run.sh <label> <measure.py|measure2.py|measure3.py> [extra llama-server args...]
# Wrap it in ~/.margin-tools/heavy.sh on the shared Mac. Results and the server log go to $BENCH_OUT (default: a temp folder).
# uitools.json is the chat UI's real tool list (34 tools), dumped from the source at babd94a; re-dump it when the tools change.
set -u
PORT="${BENCH_PORT:-8561}"; export BENCH_PORT="$PORT"
HERE="$(cd "$(dirname "$0")" && pwd)"
LABEL="$1"; SCRIPT="$2"; shift 2
WT="$(cd "$HERE/../../.." && pwd)"
export BENCH_OUT="${BENCH_OUT:-$(mktemp -d)}"; echo "results in $BENCH_OUT"
M="$HOME/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF"
# BENCH_MODEL=<gguf> and SPEC=" " use a smaller model when a second 35B does not fit in GPU memory beside the owner's server
"$HOME/.local/share/llama.cpp/bin/llama-server" -m "${BENCH_MODEL:-$M/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf}" \
  ${SPEC-"--spec-type draft-mtp --spec-draft-model $M/mtp-Qwen4-35B-A3B-Q4_0.gguf --spec-draft-n-max 3"} \
  -ngl 99 -c 32768 -np 1 -fa on --cache-type-k q8_0 --cache-type-v q8_0 --no-reasoning-preserve \
  --port $PORT --host 127.0.0.1 --tools all "$@" > "$BENCH_OUT/server-$LABEL.log" 2>&1 &
PID=$!
echo "server pid $PID"
for i in $(seq 1 300); do
  curl -sf http://127.0.0.1:$PORT/health >/dev/null 2>&1 && break
  kill -0 $PID 2>/dev/null || { echo "server died"; tail -20 "$BENCH_OUT/server-$LABEL.log"; exit 1; }
  sleep 2
done
echo "ready after ~$((i*2))s"
python3 "$HERE/$SCRIPT" "$HERE" "$WT" "$LABEL"
RC=$?
kill $PID; sleep 3; kill -0 $PID 2>/dev/null && kill -9 $PID
echo "stopped $PID rc=$RC"
