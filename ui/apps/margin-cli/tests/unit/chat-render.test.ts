import { describe, expect, it } from "vitest";
import { renderEvent } from "../../src/chat.js";

describe("renderEvent (margin-cli chat)", () => {
  it("shows the answer text", () => {
    expect(renderEvent(JSON.stringify({ event: "answer", text: " hello " }))).toBe("\nhello\n");
  });

  it("shows a shell call as one short line and its exit code", () => {
    expect(renderEvent(JSON.stringify({ arguments: JSON.stringify({ command: "ls  -la\n" }), event: "tool_call", name: "exec_shell_command" }))).toBe("  · $ ls -la ");
    expect(renderEvent(JSON.stringify({ event: "shell", exitCode: 0, refusal: null }))).toBe("    exit 0");
    expect(renderEvent(JSON.stringify({ event: "shell", exitCode: null, refusal: "outside the folder" }))).toBe("    refused: outside the folder");
  });

  it("shows a file tool with its path and hides events it does not know", () => {
    expect(renderEvent(JSON.stringify({ arguments: JSON.stringify({ path: "/x/y.ts" }), event: "tool_call", name: "read_file" }))).toBe("  · read_file /x/y.ts");
    expect(renderEvent(JSON.stringify({ event: "request" }))).toBeNull();
  });

  it("prints run warnings and passes plain text through", () => {
    expect(renderEvent(JSON.stringify({ event: "run_start", warnings: ["shell approvals: ALL"] }))).toBe("  ! shell approvals: ALL");
    expect(renderEvent("not json")).toBe("not json");
    expect(renderEvent("  ")).toBeNull();
  });
});
