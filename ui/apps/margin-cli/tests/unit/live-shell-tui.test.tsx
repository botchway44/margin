// C-467 S3: the interactive screen with a live chat's sidecar: the real turns (`ask` through runCli, the live fake and the sidecar fake) feed the controller, so the
// approval card is the one a person answers, the answer decides what the sidecar is sent, and an approve-ALL live chat says so in its status line.
import { render, cleanup } from "ink-testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { chatOptions } from "../../src/cli.js";
import { issueLiveStoreGrant } from "../../src/guard.js";
import { App } from "../../src/tui/app.js";
import { ChatController } from "../../src/tui/controller.js";
import { startLiveChat, TOKEN, type LiveChat } from "../helpers/live-chat.js";
import { FAST, armCard, flagsOf, tick } from "../helpers/tui-fake.js";

let current: LiveChat | undefined;

afterEach(async () => {
  cleanup();
  await current?.close();
  current = undefined;
});

const LIVE = "http://127.0.0.1:8124";
const stripAnsi = (text: string): string => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

async function mount(approval: "ask" | "all") {
  const c = await startLiveChat({ steps: [{ toolCalls: [{ arguments: { command: "echo hi" }, name: "exec_shell_command" }] }, { text: "done" }] });

  current = c;

  const flags = flagsOf({ folder: c.proj, model: c.model.url, "shell-approval": approval, tools: "shell", window: 8000 });
  const deps = c.deps({ liveShellUnderstood: approval === "all", liveStoreGrant: issueLiveStoreGrant(LIVE, TOKEN), shellSidecarUrl: c.side.store.url });
  const controller = new ChatController(chatOptions(deps, flags, LIVE), FAST);
  const view = render(<App controller={controller} />);

  return { c, controller, frame: (): string => stripAnsi(view.lastFrame() ?? "") };
}

async function untilCard(controller: ChatController): Promise<void> {
  for (let i = 0; i < 200 && controller.getState().approval === null; i++) await tick(20);
}

describe("the interactive screen in a live chat with the shell", () => {
  it("shows the approval card for a command that runs in the sidecar; a person's y sends it approved, and until then nothing was sent", async () => {
    const { c, controller, frame } = await mount("ask");

    controller.submit("run it");
    await untilCard(controller);

    expect(controller.getState().approval?.command).toBe("echo hi");
    expect(frame()).toContain("echo hi");
    expect(c.side.store.seen.filter((s) => s.path === "/api/shell/stream")).toEqual([]);

    await armCard(controller);
    expect(controller.pressApprovalKey("y")).toBe(true);
    await controller.idle();

    const stream = c.side.store.seen.find((s) => s.path === "/api/shell/stream");

    expect(JSON.stringify(stream?.body)).toMatch(/"approved":true/);
    expect(c.live.seen().filter((s) => /\/api\/shell\/(stream|jobs|run)|\/api\/workspace$/.test(s.path))).toEqual([]);
    expect(frame()).not.toContain("approve ALL (live)");
  });

  it("an approve-ALL live chat says so in the status line, always", async () => {
    const { frame } = await mount("all");

    await tick(40);
    expect(frame()).toContain("shell: approve ALL (live)");
  });
});
