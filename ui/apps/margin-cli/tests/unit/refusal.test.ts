import { createHarness, type InferenceClient, type Message } from "@ggml-org/llama-harness";
import { describe, expect, it } from "vitest";
import { flagRefusal, needFor, refusalText, rewriteUnknownToolResults, unknownToolName } from "../../src/tools/refusal.js";
import { run } from "../helpers/run.js";

describe("the refusal", () => {
  it("says the plan's exact words", () => {
    expect(refusalText("web_search", "the browser")).toBe("Not available in margin-cli: web_search needs the browser, which this headless run does not have. Answer from what you can read, or say you cannot.");
  });

  it("names what each kind of tool needs", () => {
    expect(needFor("write_file")).toBe("approvals");
    expect(needFor("exec_shell_command")).toBe("approvals");
    expect(needFor("browser_click")).toBe("the browser");
    expect(needFor("run_javascript")).toBe("the page");
    expect(needFor("board_show")).toBe("the page");
    expect(needFor("board_edit")).toBe("the board");
    expect(needFor("browser_upload")).toBe("the desktop app");
    expect(needFor("task_add")).toBe("a tool group this run did not switch on");
    expect(needFor("sandbox_run")).toBe("approvals");
    expect(needFor("schedule_create")).toBe("approvals");
    expect(needFor("web_search")).toBe("a tool group this run did not switch on");
    expect(needFor("web_fetch")).toBe("a tool group this run did not switch on");
    expect(needFor("computer_click")).toBe("the desktop app");
    expect(needFor("gmail_search")).toBe("a connector");
  });

  it("the --tools flag refuses anything but v1 with the same words and exit 2", async () => {
    const ran = await run(["ask", "--tools", "all", "--store", "http://127.0.0.1:41999", "--model", "http://127.0.0.1:41998", "--conv", "c", "--question", "q"]);

    expect(ran.code).toBe(2);
    expect(ran.stderr).toContain("Not available in margin-cli: --tools all needs");
    expect(ran.stderr).toContain("which this headless run does not have. Answer from what you can read, or say you cannot.");
    expect(flagRefusal("all")).toContain("--tools all");
    expect(ran.stdout).toBe("");
  });

  it("rewrites the harness's own unknown-tool text, by the real harness (so a change to its words turns this red)", async () => {
    let turn = 0;
    const seen: Message[][] = [];
    const client: InferenceClient = {
      async *stream(request) {
        seen.push(request.messages);

        if (turn++ === 0) yield { toolCalls: [{ function: { arguments: "{}", name: "web_search" }, id: "c1", type: "function" }], type: "tool_calls" };
        else yield { delta: "done", type: "text" };
      },
    };
    const events = [];

    for await (const e of createHarness(client).run([{ content: "hi", role: "user" }], [])) events.push(e);

    const result = events.find((e) => e.type === "tool_result");

    expect(result?.type === "tool_result" && unknownToolName(result.result.content)).toBe("web_search");

    const second = rewriteUnknownToolResults(seen[1] ?? []);
    const tool = second.find((m) => m.role === "tool");

    expect(tool?.content).toBe(refusalText("web_search", "a tool group this run did not switch on"));
  });
});
