import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collector, jsonLines } from "../../src/events.js";
import { sha256, stableStringify } from "../../src/hash.js";
import { createRecorder } from "../../src/recorder.js";

describe("events", () => {
  it("jsonLines writes one object per line", () => {
    const out: string[] = [];

    jsonLines((l) => out.push(l)).emit({ event: "run_end", exit: "complete", toolCalls: 1, turns: 2 });

    expect(out).toEqual(['{"event":"run_end","exit":"complete","toolCalls":1,"turns":2}\n']);
  });

  it("stableStringify ignores key order, so the hash of a body does not depend on how it was built", () => {
    expect(stableStringify({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(stableStringify({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }));
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("the recorder emits a request event and, with a folder, writes the body", () => {
    const sink = collector();
    const dir = join(mkdtempSync(join(tmpdir(), "rec-")), "dump");
    const recorder = createRecorder(sink, dir);

    recorder.record({ messages: [{ content: "hi", role: "user" }], stream: true, tools: [] });
    recorder.record({ messages: [{ content: "a", role: "user" }, { content: "b", role: "assistant" }], stream: true });

    expect(readdirSync(dir)).toEqual(["request-001.json", "request-002.json"]);
    expect(JSON.parse(readFileSync(join(dir, "request-001.json"), "utf8")).messages[0].content).toBe("hi");
    expect(sink.events.map((e) => (e.event === "request" ? e.messages : -1))).toEqual([1, 2]);
    expect(sink.events[0]).toMatchObject({ event: "request", sha256: expect.stringMatching(/^[0-9a-f]{64}$/), tools: 0 });
    expect(recorder.count()).toBe(2);
  });
});
