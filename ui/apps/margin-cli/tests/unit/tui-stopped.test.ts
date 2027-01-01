// C-508: the interactive chat after a run the guards stopped: the notice, and no "turn ended with exit 1" line on top of it.
import { describe, expect, it } from "vitest";
import { ChatController } from "../../src/tui/controller.js";
import { FAST, fakeChat, tick } from "../helpers/tui-fake.js";

async function turnEndingWith(exit: string): Promise<string[]> {
  const { chat } = fakeChat(async (api) => {
    api.emit({ event: "answer", exit, final: false, ms: 5, predictedN: 3, promptN: 10, text: "Let me search again" });
    api.emit({ event: "run_end", exit, toolCalls: 3, turns: 5 });

    return 1;
  });
  const controller = new ChatController(chat, FAST);

  controller.submit("go");
  await tick();
  await controller.idle();

  return controller.getState().items.flatMap((item) => (item.kind === "notice" ? [item.text] : []));
}

describe("tui: a stopped run", () => {
  it("a loop shows the stop notice only, not the exit line", async () => {
    const notices = await turnEndingWith("loop");

    expect(notices).toContain("Stopped: the model kept repeating the same call. Send a message to steer it.");
    expect(notices.join("\n")).not.toContain("turn ended with exit");
  });

  it("an unexplained failure still shows the exit line", async () => {
    expect((await turnEndingWith("error: boom")).join("\n")).toContain("turn ended with exit 1");
  });
});
