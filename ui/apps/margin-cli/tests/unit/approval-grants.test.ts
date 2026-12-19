import { describe, expect, it } from "vitest";
import { ApprovalGate, promptText } from "../../src/approval.js";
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
