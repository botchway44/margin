"""Traces: send what the app does to Phoenix (a local trace viewer) while it runs. Stdlib only.

The desktop app starts Phoenix on 127.0.0.1:6026 (Home > Systems > Traces). While it answers there, every app
event (runlog.py) and every scheduled job run (with a child span per tool step) is sent as an OpenTelemetry
span, OTLP over HTTP with a JSON body, to /v1/traces, into the project "llama-ui-lab".

Never in the way: spans are put on a small queue and a background thread sends them; a full queue drops the
newest span; nothing here raises into the caller. If Phoenix does not answer, it is checked again at most every
10 seconds and the spans are dropped meanwhile. Metadata only, like the run log: no chat text.
"""

from __future__ import annotations

import json
import queue
import secrets
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Mapping

PROJECT = "llama-ui-lab"
QUEUE_SIZE = 500
BATCH = 50
RECHECK_SECONDS = 10.0
SPAN_KIND_INTERNAL = 1


def _value(v: object) -> dict[str, object]:
    if isinstance(v, bool):
        return {"boolValue": v}
    if isinstance(v, int):
        return {"intValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    if isinstance(v, str):
        return {"stringValue": v}
    return {"stringValue": json.dumps(v, ensure_ascii=False, default=str)[:2000]}


def _num(value: object, default: float) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else default


def _attrs(values: Mapping[str, object]) -> list[dict[str, object]]:
    return [{"key": k, "value": _value(v)} for k, v in values.items() if v is not None]


def make_span(name: str, start: float, end: float, attributes: Mapping[str, object], trace_id: str | None = None,
              parent_id: str | None = None, ok: bool = True, error: str = "") -> dict[str, object]:
    span: dict[str, object] = {
        "traceId": trace_id or secrets.token_hex(16), "spanId": secrets.token_hex(8), "name": name, "kind": SPAN_KIND_INTERNAL,
        "startTimeUnixNano": str(int(start * 1e9)), "endTimeUnixNano": str(int(max(end, start) * 1e9)),
        "attributes": _attrs(attributes), "status": {"code": 1 if ok else 2, "message": "" if ok else error[:300]},
    }
    if parent_id:
        span["parentSpanId"] = parent_id
    return span


def payload(spans: list[dict[str, object]]) -> dict[str, object]:
    return {"resourceSpans": [{
        "resource": {"attributes": _attrs({"service.name": "llama-ui-lab", "openinference.project.name": PROJECT})},
        "scopeSpans": [{"scope": {"name": "chatstore"}, "spans": spans}],
    }]}


class Exporter:
    def __init__(self, url: str, queue_size: int = QUEUE_SIZE, timeout: float = 3.0) -> None:
        self.endpoint = url.rstrip("/") + "/v1/traces"
        self.timeout = timeout
        self.queue: queue.Queue[dict[str, object]] = queue.Queue(maxsize=queue_size)
        self.sent = 0
        self.dropped = 0
        self._down_until = 0.0
        self._wake = threading.Event()
        self._closed = False
        self._thread = threading.Thread(target=self._loop, name="traces", daemon=True)
        self._thread.start()

    def add(self, span: dict[str, object]) -> None:
        """Queue a span. Returns at once: a full queue, or Phoenix being down, drops it."""
        if self._closed:
            self.dropped += 1
            return
        try:
            self.queue.put_nowait(span)
            self._wake.set()
        except queue.Full:
            self.dropped += 1

    def _post(self, spans: list[dict[str, object]]) -> bool:
        request = urllib.request.Request(self.endpoint, data=json.dumps(payload(spans)).encode(), method="POST",
                                         headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return 200 <= response.status < 300
        except (urllib.error.URLError, OSError, ValueError):
            return False

    def _loop(self) -> None:
        while not self._closed:
            self._wake.wait(1.0)
            self._wake.clear()
            self.flush()

    def flush(self) -> None:
        while True:
            spans: list[dict[str, object]] = []
            while len(spans) < BATCH:
                try:
                    spans.append(self.queue.get_nowait())
                except queue.Empty:
                    break
            if not spans:
                return
            if time.monotonic() < self._down_until:
                self.dropped += len(spans)
                continue
            if self._post(spans):
                self.sent += len(spans)
            else:
                self.dropped += len(spans)
                self._down_until = time.monotonic() + RECHECK_SECONDS

    def close(self) -> None:
        self._closed = True
        self._wake.set()


_exporter: Exporter | None = None


def configure(url: str | None) -> Exporter | None:
    """Turn the exporter on for this Phoenix address (or off with None / an empty address)."""
    global _exporter
    if _exporter:
        _exporter.close()
    _exporter = Exporter(url) if url else None
    return _exporter


def emit_event(kind: str, conv_id: str | None, data: object, stamp: float) -> None:
    exporter = _exporter
    if exporter is None:
        return
    try:
        attributes: dict[str, object] = {"openinference.span.kind": "CHAIN", "event.kind": kind}
        if conv_id:
            attributes["session.id"] = conv_id
        if isinstance(data, dict):
            for key, value in data.items():
                attributes[f"event.{key}"] = value
        elif data is not None:
            attributes["event.data"] = data
        failed = kind.endswith("failed") or kind.endswith("error")
        exporter.add(make_span(kind, stamp, stamp, attributes, ok=not failed, error=str(attributes.get("event.error", kind))))
    except Exception:  # noqa: BLE001  tracing must never break the app
        pass


def emit_job_run(job: Mapping[str, object], record: Mapping[str, object]) -> None:
    exporter = _exporter
    if exporter is None:
        return
    try:
        start = _num(record.get("started"), time.time())
        end = _num(record.get("finished"), start)
        status = str(record.get("status", ""))
        ok = status == "ok"
        trace_id = secrets.token_hex(16)
        root = make_span(f"job: {job.get('name', 'job')}", start, end, {
            "openinference.span.kind": "CHAIN", "session.id": f"job-{job.get('id', '')}", "job.id": job.get("id"),
            "job.status": status, "job.trigger": record.get("trigger"), "output.value": str(record.get("answer", ""))[:1000],
        }, trace_id=trace_id, ok=ok, error=str(record.get("error", status)))
        exporter.add(root)
        steps = record.get("steps")
        if isinstance(steps, list) and steps:
            parent = str(root["spanId"])
            slot = (end - start) / len(steps)
            for i, step in enumerate(steps):
                if not isinstance(step, dict):
                    continue
                s_start = _num(step.get("start"), start + i * slot)
                s_end = _num(step.get("end"), s_start + slot)
                step_ok = step.get("ok") is not False
                exporter.add(make_span(str(step.get("tool", "tool")), s_start, s_end, {
                    "openinference.span.kind": "TOOL", "tool.name": step.get("tool"), "input.value": step.get("args"),
                    "output.value": str(step.get("result", ""))[:500], "tool.ok": step_ok,
                }, trace_id=trace_id, parent_id=parent, ok=step_ok, error=str(step.get("result", ""))[:200]))
    except Exception:  # noqa: BLE001
        pass
