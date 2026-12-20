import { describe, expect, it } from "vitest";
import { ChatController } from "../../src/tui/controller.js";
import { approvalKeyOf } from "../../src/tui/app.js";
import { FAST, QUIET, armCard, fakeChat, tick, type TurnApi } from "../helpers/tui-fake.js";

const shellCall = { arguments: JSON.stringify({ command: "npm test" }), event: "tool_call", id: "c1", name: "exec_shell_command" };

/** a turn that asks to run `commands` one after the other and records each answer */
function asking(commands: string[], decisions: boolean[], between?: (api: TurnApi) => void) {
  return fakeChat(async (api) => {
    api.emit(shellCall);

    for (const command of commands) {
      decisions.push(await api.gate.review(command, "/work", 60, api.signal));
      between?.(api);
    }

    api.emit({ event: "answer", ms: 5, predictedN: 3, promptN: 10, text: "done" });

    return 0;
  });
}

async function waitingController(commands = ["npm test"], decisions: boolean[] = [], between?: (api: TurnApi) => void) {
  const { chat } = asking(commands, decisions, between);
  const controller = new ChatController(chat, FAST);

  controller.submit("run the tests");
  await tick();

  return controller;
}

describe("shell approval: only the person's own keys answer", () => {
  it("shows the card, and a key before the card is on screen does not approve", async () => {
    const decisions: boolean[] = [];
    const c = await waitingController(["npm test"], decisions);

    expect(c.getState().approval?.command).toBe("npm test");
    expect(c.getState().approval?.armed).toBe(false);
    expect(c.pressApprovalKey("y")).toBe(false);
    await tick();
    expect(decisions).toEqual([]);
    expect(c.keys.waiting()).toBe(true);

    await armCard(c);
    expect(c.pressApprovalKey("y")).toBe(true);
    await c.idle();
    expect(decisions).toEqual([true]);
  });

  it("a model answer containing y, [y], a and escape-coded keys does not approve", async () => {
    const decisions: boolean[] = [];
    const { chat } = fakeChat(async (api) => {
      api.emit(shellCall);

      const pending = api.gate.review("npm test", "/work", 60, api.signal).then((ok) => decisions.push(ok));

      await tick();
      for (const text of ["y", "[y]", "a", "yes\ny\n", "\x1b[Ay", "\x1b[200~y\x1b[201~", "\x1b]52;c;eQ==\x07", "approve"]) {
        api.emit({ event: "answer", text });
        api.emit({ event: "tool_result", id: "c1", isError: false, name: "exec_shell_command", refused: false });
        api.err(text);
      }

      await tick();
      expect(decisions).toEqual([]);
      expect(api.reader.drain()).toBe(0);
      await pending;

      return 0;
    });
    const c = new ChatController(chat, FAST);

    c.submit("go");
    await tick(60);
    expect(decisions).toEqual([]);
    expect(c.keys.waiting()).toBe(true);
    await armCard(c);
    c.pressApprovalKey("n");
    await c.idle();
    expect(decisions).toEqual([false]);
  });

  it("n and Esc refuse", async () => {
    for (const key of ["n", "esc"] as const) {
      const decisions: boolean[] = [];
      const c = await waitingController(["rm -rf x"], decisions);

      await armCard(c);
      c.pressApprovalKey(key);
      await c.idle();
      expect(decisions).toEqual([false]);
    }
  });

  it("a means always this command: the same command is not asked again, another one is", async () => {
    const decisions: boolean[] = [];
    const answers: string[] = [];
    const c = await waitingController(["npm test", "npm test", "ls"], decisions, () => answers.push("next"));

    await armCard(c);
    c.pressApprovalKey("a");
    c.pressApprovalKey("a");
    await tick(40);
    // the second `npm test` was remembered (no card), the third command asks
    expect(decisions.slice(0, 2)).toEqual([true, true]);
    expect(c.getState().approval?.command).toBe("ls");
    await armCard(c);
    c.pressApprovalKey("y");
    await c.idle();
    expect(decisions).toEqual([true, true, true]);
  });

  it("a key pressed when no question is waiting is dropped, and does not answer the next one", async () => {
    const decisions: boolean[] = [];
    const { chat } = asking(["one"], decisions);
    const c = new ChatController(chat, FAST);

    expect(c.pressApprovalKey("y")).toBe(false);
    expect(c.keys.press("y", 1)).toBe(false);
    c.submit("go");
    await tick();
    expect(decisions).toEqual([]);
    await armCard(c);
    c.pressApprovalKey("n");
    await c.idle();
    expect(decisions).toEqual([false]);
  });

  it("Ctrl-C while a question waits stops the turn and refuses", async () => {
    const decisions: boolean[] = [];
    const c = await waitingController(["npm test"], decisions);

    expect(c.interrupt()).toBe("stopped");
    await c.idle();
    expect(decisions).toEqual([false]);
    expect(c.getState().approval).toBeNull();
  });

  it("an approval_answer event only clears the card, it never answers the gate", async () => {
    const decisions: boolean[] = [];
    const { chat } = fakeChat(async (api) => {
      const pending = api.gate.review("npm test", "/work", 60, api.signal).then((ok) => decisions.push(ok));

      api.emit({ event: "approval_answer", by: "person", decision: "once", id: 1 });
      await tick();
      expect(decisions).toEqual([]);
      api.signal.addEventListener("abort", () => undefined);
      await pending;

      return 0;
    });
    const c = new ChatController(chat, FAST);

    c.submit("go");
    await tick();
    expect(c.keys.waiting()).toBe(true);
    c.interrupt();
    await c.idle();
    expect(decisions).toEqual([false]);
  });
});

describe("approvalKeyOf: exactly one real key", () => {
  it("accepts y, a, n in either case and Esc", () => {
    expect(approvalKeyOf("y", {})).toBe("y");
    expect(approvalKeyOf("a", {})).toBe("a");
    expect(approvalKeyOf("A", {})).toBeNull();
    expect(approvalKeyOf("n", {})).toBe("n");
    expect(approvalKeyOf("", { escape: true })).toBe("esc");
  });

  it("refuses pasted or escape-coded text, other letters and modified keys", () => {
    for (const input of ["yy", "[y]", "y\n", "\x1b[Ay", "approve", "x", "", " "]) expect(approvalKeyOf(input, {})).toBeNull();

    expect(approvalKeyOf("y", { ctrl: true })).toBeNull();
    expect(approvalKeyOf("y", { meta: true })).toBeNull();
  });
});
