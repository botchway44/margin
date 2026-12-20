import { describe, expect, it } from "vitest";
import { ApprovalGate, promptText, type ApprovalDecision } from "../../src/approval.js";
import { collector } from "../../src/events.js";

describe("grants in the approval request", () => {
  it("the gate carries the grants the store reported, into the event and the prompt", async () => {
    const sink = collector();
    const gate = new ApprovalGate("ask", { answer: async () => ({ decision: "once", source: "person" }) }, sink);

    gate.setGrants(["network", "path:/data"]);
    await gate.review("ls", "/proj", 120);

    const request = sink.events.find((e) => e.event === "approval_request");

    expect(request?.event === "approval_request" && request.grants).toEqual(["network", "path:/data"]);
    expect(promptText({ command: "ls", folder: "/proj", flagged: null, grants: ["network"], id: 1, timeoutSec: 120, tool: "exec_shell_command" })).toContain("grants in force: network");
  });
});

describe("a live chat is told when `a` approves all", () => {
  it("the gate calls onApproveAll once, when the person's answer is all (not for a plain yes)", async () => {
    const calls: string[] = [];
    const answers: ApprovalDecision[] = ["once", "all"];
    const responder = { answer: () => Promise.resolve({ decision: answers.shift() ?? "refuse", source: "person" as const }) };
    const gate = new ApprovalGate("ask", responder, collector(), [], () => void calls.push("said"));

    expect(await gate.review("a", "/w", 5)).toBe(true);
    expect(calls).toEqual([]);
    expect(await gate.review("b", "/w", 5)).toBe(true);
    expect(await gate.review("c", "/w", 5)).toBe(true);
    expect(calls).toEqual(["said"]);
  });
});
