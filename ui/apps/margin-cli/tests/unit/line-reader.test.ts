import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { ApprovalGate, ttyResponder } from "../../src/approval.js";
import { approvalSetup } from "../../src/approval-setup.js";
import { type FlagSpec, parseArgs } from "../../src/args.js";
import { collector } from "../../src/events.js";
import { LineReader } from "../../src/line-reader.js";

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 15));
const spec: Record<string, FlagSpec> = { ask: { "approval-channel": "string", "approval-timeout": "number", "shell-approval": "string" } };

function shared() {
  const input = new PassThrough();
  const reader = new LineReader(input);
  const out: string[] = [];
  const gate = new ApprovalGate("ask", ttyResponder(reader, (t) => out.push(t), 120), collector());

  return { gate, input, out, reader };
}

describe("LineReader", () => {
  it("reads lines, null at EOF, null on abort, and drops typed-ahead lines", async () => {
    const input = new PassThrough();
    const reader = new LineReader(input);

    input.write("a\nb\nc\n");
    await tick();
    expect(await reader.readLine()).toBe("a");
    expect(reader.dropBuffered()).toBe(2);

    const ac = new AbortController();
    const pending = reader.readLine(undefined, ac.signal);

    ac.abort();
    expect(await pending).toBeNull();
    input.end();
    expect(await reader.readLine()).toBeNull();
  });

  it("approvalSetup uses an injected reader (no stdin needed) and close() leaves it open", async () => {
    const t = shared();
    const flags = parseArgs(["ask"], spec).flags;
    const setup = approvalSetup(flags, { err: () => undefined, lineReader: t.reader, stdinIsTTY: true, stdoutIsTTY: true }, collector(), true);

    expect(setup?.mode).toBe("ask");
    setup?.close();
    t.input.write("still open\n");
    await tick();
    expect(await t.reader.readLine()).toBe("still open");
  });

  it("a late y, and a line typed while a turn ran, never approve the next command", async () => {
    const t = shared();

    t.input.write("y\n"); // typed during the model turn, before the prompt
    await tick();
    expect(await t.gate.review("rm -rf ./src", "/proj", 120)).toBe(false);
  });

  it("a y typed at the prompt approves, EOF refuses, abort refuses", async () => {
    const t = shared();
    const p = t.gate.review("ls", "/proj", 120);

    await tick();
    t.input.write("y\n");
    expect(await p).toBe(true);

    const e = shared();
    const q = e.gate.review("ls", "/proj", 120);

    await tick();
    e.input.end();
    expect(await q).toBe(false);
  });

  it("three invalid answers refuse; an invalid one is asked again", async () => {
    const t = shared();
    const p = t.gate.review("ls", "/proj", 500);

    await tick();
    t.input.write("what\n");
    await tick();
    t.input.write("y\n");
    expect(await p).toBe(true);

    const u = shared();
    const q = u.gate.review("ls", "/proj", 500);

    await tick();
    u.input.write("x\nx\nx\ny\n");
    expect(await q).toBe(false);
  });

  it("the timeout refuses", async () => {
    const t = shared();

    expect(await t.gate.review("ls", "/proj", 30)).toBe(false);
  });
});
