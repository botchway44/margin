"""Traces: send what the app does to Phoenix (a local trace viewer) while it runs. Stdlib only.

The desktop app starts Phoenix on 127.0.0.1:6026 (Home > Systems > Traces). While it answers there, every app
event (runlog.py) and every scheduled job run (with a child span per tool step) is sent as an OpenTelemetry
span, OTLP over HTTP (a protobuf body: Phoenix answers 415 to JSON, so it is encoded by hand below), to /v1/traces, into the project "llama-ui-lab".

Never in the way: spans are put on a small queue and a background thread sends them; a full queue drops the
newest span; nothing here raises into the caller. If Phoenix does not answer, it is checked again at most every
10 seconds and the spans are dropped meanwhile. Metadata only, like the run log: no chat text.
"""

from __future__ import annotations

import json
import queue
import secrets
import struct
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Mapping
from dataclasses import dataclass

PROJECT = "llama-ui-lab"
QUEUE_SIZE = 500
BATCH = 50
RECHECK_SECONDS = 10.0
SPAN_KIND_INTERNAL = 1


@dataclass
class Span:
    name: str
    start: float
    end: float
    attributes: Mapping[str, object]
    trace_id: str
    span_id: str
    parent_id: str | None = None
    ok: bool = True
    error: str = ""


def _num(value: object, default: float) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else default


def make_span(name: str, start: float, end: float, attributes: Mapping[str, object], trace_id: str | None = None,
              parent_id: str | None = None, ok: bool = True, error: str = "") -> Span:
    return Span(name, start, end, dict(attributes), trace_id or secrets.token_hex(16), secrets.token_hex(8), parent_id, ok, "" if ok else error[:300])


RESOURCE = {"service.name": "llama-ui-lab", "openinference.project.name": PROJECT}


# -- OTLP protobuf, by hand (only the few messages used here) ---------------------------------------------
def _varint(n: int) -> bytes:
    out = bytearray()
    n &= (1 << 64) - 1
    while n > 0x7F:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    out.append(n)
    return bytes(out)


def _field(number: int, wire: int, body: bytes) -> bytes:
    return _varint(number << 3 | wire) + body


def _bytes(number: int, data: bytes) -> bytes:
    return _field(number, 2, _varint(len(data)) + data) if data else b""


def _str(number: int, text: str) -> bytes:
    return _bytes(number, text.encode("utf-8"))


def _int(number: int, n: int) -> bytes:
    return _field(number, 0, _varint(n)) if n else b""


def _fixed64(number: int, n: int) -> bytes:
    return _field(number, 1, n.to_bytes(8, "little"))


def _any_value(v: object) -> bytes:
    if isinstance(v, bool):
        return _field(2, 0, _varint(1 if v else 0))
    if isinstance(v, int):
        return _field(3, 0, _varint(v))
    if isinstance(v, float):
        return _field(4, 1, struct.pack("<d", v))
    return _field(1, 2, _varint(len(str(v).encode())) + str(v).encode())


def _key_values(number: int, values: Mapping[str, object]) -> bytes:
    out = b""
    for k, v in values.items():
        if v is None:
            continue
        if not isinstance(v, (bool, int, float, str)):
            v = json.dumps(v, ensure_ascii=False, default=str)[:2000]
        out += _bytes(number, _str(1, k) + _bytes(2, _any_value(v)))
    return out


def encode(spans: list[Span], resource: Mapping[str, object]) -> bytes:
    """An ExportTraceServiceRequest: one resource, one scope, these spans."""
    body = b""
    for sp in spans:
        status = _str(2, sp.error) + _int(3, 1 if sp.ok else 2)
        body += _bytes(2, _bytes(1, bytes.fromhex(sp.trace_id)) + _bytes(2, bytes.fromhex(sp.span_id)) + _bytes(4, bytes.fromhex(sp.parent_id or ""))
                       + _str(5, sp.name) + _int(6, 1) + _fixed64(7, int(sp.start * 1e9)) + _fixed64(8, int(max(sp.end, sp.start) * 1e9))
                       + _key_values(9, sp.attributes) + _bytes(15, status))
    scope = _bytes(1, _str(1, "chatstore"))
    return _bytes(1, _bytes(1, _key_values(1, resource)) + _bytes(2, scope + body))


class Exporter:
    def __init__(self, url: str, queue_size: int = QUEUE_SIZE, timeout: float = 3.0) -> None:
        self.endpoint = url.rstrip("/") + "/v1/traces"
        self.timeout = timeout
        self.queue: queue.Queue[Span] = queue.Queue(maxsize=queue_size)
        self.sent = 0
        self.dropped = 0
        self._down_until = 0.0
        self._wake = threading.Event()
        self._closed = False
        self._thread = threading.Thread(target=self._loop, name="traces", daemon=True)
        self._thread.start()

    def add(self, span: Span) -> None:
        """Queue a span. Returns at once: a full queue, or Phoenix being down, drops it."""
        if self._closed:
            self.dropped += 1
            return
        try:
            self.queue.put_nowait(span)
            self._wake.set()
        except queue.Full:
            self.dropped += 1

    def _post(self, spans: list[Span]) -> bool:
        request = urllib.request.Request(self.endpoint, data=encode(spans, RESOURCE), method="POST",
                                         headers={"content-type": "application/x-protobuf"})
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
            spans: list[Span] = []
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


_PRIVATE_TOOLS = {"google_accounts", "gmail_search", "gmail_read", "calendar_list", "drive_search", "drive_read", "contacts_search", "tasks_list"}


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
            parent = root.span_id
            slot = (end - start) / len(steps)
            for i, step in enumerate(steps):
                if not isinstance(step, dict):
                    continue
                s_start = _num(step.get("start"), start + i * slot)
                s_end = _num(step.get("end"), s_start + slot)
                step_ok = step.get("ok") is not False
                private = str(step.get("tool", "")) in _PRIVATE_TOOLS  # mail and calendar text never leaves the job's own record
                exporter.add(make_span(str(step.get("tool", "tool")), s_start, s_end, {
                    "openinference.span.kind": "TOOL", "tool.name": step.get("tool"), "input.value": "(private)" if private else step.get("args"),
                    "output.value": "(private)" if private else str(step.get("result", ""))[:500], "tool.ok": step_ok,
                }, trace_id=trace_id, parent_id=parent, ok=step_ok, error="" if private else str(step.get("result", ""))[:200]))
    except Exception:  # noqa: BLE001
        pass
