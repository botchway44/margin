"""C-113 PR 4 (interactive first): the person's time to first token while a job step is running, before vs after.

Against a THROWAWAY llama-server on $BENCH_PORT (run.sh) and a throwaway in-process store on a random port and a temp db (never 8123/8124/~/.margin).
  before: the job step is the old call (non-streaming, cannot be cancelled); the person sends 4 s into it and waits behind it.
  after : the job step goes through ModelGate.chat (streamed); the person's page posts /api/model/interactive (the real route),
          the gate closes the step, and the person's request starts. Time to first token counts from the moment the person acts.
Also reports how long the cancelled step takes to run again once the person is done (its prefix is still cached).
usage via run.sh: SPEC=... run.sh <label> measure6.py
"""
import json, os, statistics, sys, tempfile, threading, time, urllib.error, urllib.request
from datetime import datetime

BASE = f"http://127.0.0.1:{os.environ.get('BENCH_PORT', '8561')}"
HERE, WT, LABEL = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, f"{WT}/store/src")
from chatstore.principles import CHAT_PRINCIPLES  # noqa: E402
from chatstore.agent_run import SYSTEM as JOB_SYSTEM, TOOLS as JOB_TOOLS  # noqa: E402
from chatstore.model_gate import ModelCancelled, ModelGate  # noqa: E402
from chatstore.db import Store  # noqa: E402
from chatstore.server import make_server  # noqa: E402
from chatstore.principles import JOB_PRINCIPLES  # noqa: E402

ROUNDS = 3
OUT = os.environ.get("BENCH_OUT", ".")
# no `tools` here: a tool grammar and ignore_eos cannot be combined on newer models (the server answers 400). The step's length is what the person waits behind.
job_body = {"model": "local", "temperature": 0.3, "max_tokens": 2048, "ignore_eos": True, "cache_prompt": True,
            "chat_template_kwargs": {"enable_thinking": False},
            "messages": [{"role": "system", "content": JOB_SYSTEM.format(name="Weekly review", now=datetime.now().strftime("%A %Y-%m-%d %H:%M"), access="", principles=JOB_PRINCIPLES)},
                         {"role": "user", "content": "Write a long, detailed report (at least 900 words) on how tea trading grew along the Silk Road. Do not use any tools."}]}
person_body = {"model": "local", "temperature": 0.3, "max_tokens": 24, "stream": True, "cache_prompt": True,
               "chat_template_kwargs": {"enable_thinking": False},
               "messages": [{"role": "system", "content": CHAT_PRINCIPLES}, {"role": "user", "content": "Say hello in five words."}]}


def post(path, body, timeout=900):
    req = urllib.request.Request(BASE + path, json.dumps(body).encode(), {"content-type": "application/json"})
    return urllib.request.urlopen(req, timeout=timeout)


def old_job_step(done):
    """What agent_run._chat did before this PR: one non-streaming request nobody can close."""
    body = {**job_body, "stream": False}
    with post("/v1/chat/completions", body) as r:
        json.loads(r.read())
    done.append(time.time())


def person_first_token(t0):
    with post("/v1/chat/completions", person_body) as r:
        for line in r:
            if line.startswith(b"data:") and b'"content"' in line and b'"content":""' not in line and b"[DONE]" not in line:
                return time.time() - t0
    return None


def wait_idle():
    for _ in range(300):
        with urllib.request.urlopen(BASE + "/slots", timeout=5) as r:
            if not any(s.get("is_processing") for s in json.load(r)):
                return
        time.sleep(1)


def before_round():
    done: list[float] = []
    t = threading.Thread(target=old_job_step, args=(done,))
    t.start()
    time.sleep(4)  # the step is running (prefill is long done, it is generating)
    t0 = time.time()
    ttft = person_first_token(t0)
    t.join()
    wait_idle()
    return {"ttft_s": round(ttft, 2)}


def after_round(gate, store_port):
    result: list[object] = []

    def job():
        try:
            gate.chat(job_body, 900)
            result.append("finished")
        except ModelCancelled:
            result.append("cancelled")

    t = threading.Thread(target=job)
    t.start()
    time.sleep(4)
    t0 = time.time()
    req = urllib.request.Request(f"http://127.0.0.1:{store_port}/api/model/interactive", b"{}", {"content-type": "application/json"}, method="POST")
    urllib.request.urlopen(req, timeout=5).read()
    ttft = person_first_token(t0)
    t.join()
    wait_idle()
    t1 = time.time()  # the step runs again once the person is idle: how long until its first token (prefix cached)?
    retry = None
    with post("/v1/chat/completions", {**job_body, "stream": True, "max_tokens": 8}) as r:
        for line in r:
            if line.startswith(b"data:") and b'"content"' in line and b'"content":""' not in line and b"[DONE]" not in line:
                retry = time.time() - t1
                break
    wait_idle()
    return {"ttft_s": round(ttft, 2), "step": result[0], "retry_first_token_s": round(retry, 2) if retry else None}


# warm up (load, cache the job prefix once); a server that just said healthy can still answer 503 while it finishes loading
for _ in range(60):
    try:
        old_job_step([])
        break
    except urllib.error.HTTPError:
        time.sleep(2)
wait_idle()
before = [before_round() for _ in range(ROUNDS)]
gate = ModelGate(BASE, idle_seconds=0)  # idle 0 so the retry timing is not 20 s of waiting; the 20 s is a constant of the gate, not measured here
server = make_server(Store(os.path.join(tempfile.mkdtemp(), "bench.db")), 0, gate=gate)
threading.Thread(target=server.serve_forever, daemon=True).start()
after = [after_round(gate, server.server_port) for _ in range(ROUNDS)]
server.shutdown()
summary = {"before_ttft_s": [r["ttft_s"] for r in before], "before_median_s": statistics.median(r["ttft_s"] for r in before),
           "after_ttft_s": [r["ttft_s"] for r in after], "after_median_s": statistics.median(r["ttft_s"] for r in after),
           "after_steps": [r["step"] for r in after], "retry_first_token_s": [r["retry_first_token_s"] for r in after]}
print(json.dumps(summary, indent=1))
json.dump({"before": before, "after": after, "summary": summary}, open(f"{OUT}/measure6-{LABEL}.json", "w"), indent=1)
