// C-467 S2b concurrency: the notice that the app moved the chat on shows in the plain loop AND the Ink screen, and a model slot the app holds is said after 3 s.
import { describe, expect, it } from "vitest";
import { parseEventLine } from "../../src/event-view.js";
import { cleanView } from "../../src/tui/clean-view.js";
import { applyView, initialState } from "../../src/tui/state.js";
import { StatusLine, WAITING_TEXT } from "../../src/chat-status.js";
import { renderEvent } from "../../src/chat.js";
import { ChatController } from "../../src/tui/controller.js";
import { FAST, fakeChat, tick } from "../helpers/tui-fake.js";

const notice = JSON.stringify({ command: "ask", data: { notice: "the app moved this chat on; your reply was kept as a side branch" }, event: "info" });

describe("the side-branch notice", () => {
  it("is a line of the plain loop", () => {
    expect(renderEvent(notice)).toBe("the app moved this chat on; your reply was kept as a side branch");
  });

  it("is a notice item of the interactive screen", () => {
    const view = parseEventLine(notice);

    expect(view).not.toBeNull();

    const state = applyView(initialState(), cleanView(view ?? { kind: "text", text: "" }), 0);

    expect(state.items).toEqual([{ kind: "notice", level: "info", text: "the app moved this chat on; your reply was kept as a side branch" }]);
  });

  it("other info events (a notebook error, a first-token mark) stay silent", () => {
    for (const data of [{ error: "x" }, { firstToken: true }]) expect(renderEvent(JSON.stringify({ command: "ask", data, event: "info" }))).toBeNull();
  });
});

describe("waiting for the model", () => {
  const request = JSON.stringify({ event: "request", messages: 1, sha256: "x", tools: 0, estimatedTokens: 1 });
  const token = JSON.stringify({ command: "ask", data: { firstToken: true }, event: "info" });

  it("after 3 s with no first token the status line says so, only in the live store", () => {
    let now = 0;
    const live = new StatusLine(() => now, true);
    const own = new StatusLine(() => now, false);

    for (const s of [live, own]) s.onEvent(request);

    now = 2900;
    expect(live.render()).not.toContain(WAITING_TEXT);
    now = 3100;
    expect(live.render()).toContain("waiting for the model (the app may be using it)");
    expect(own.render()).not.toContain(WAITING_TEXT);
  });

  it("a first token ends the waiting; the next request starts it again", () => {
    let now = 0;
    const s = new StatusLine(() => now, true);

    s.onEvent(request);
    now = 5000;
    s.onEvent(token);
    expect(s.render()).not.toContain(WAITING_TEXT);
    s.onEvent(request);
    now = 9000;
    expect(s.render()).toContain(WAITING_TEXT);
  });
});

describe("the interactive screen, through a real controller", () => {
  it("shows the side-branch notice and says the model is awaited after 3 s in the live store only", async () => {
    let t = 0;

    for (const live of [true, false]) {
      const { chat } = fakeChat(async (api) => {
        api.emit({ estimatedTokens: 1, event: "request", messages: 1, sha256: "x", tools: 0 });
        api.emit(JSON.parse(notice));
        await tick(120);

        return 0;
      });

      chat.live = live;

      const c = new ChatController(chat, { ...FAST, now: () => t });

      c.submit("q");
      await tick(40);
      expect(c.getState().items.some((i) => i.kind === "notice" && i.text.includes("kept as a side branch"))).toBe(true);
      t = 2900;
      expect(c.waitingForModel()).toBe(false);
      t = 3100;
      expect(c.waitingForModel()).toBe(live);
      await tick(160);
      expect(c.waitingForModel()).toBe(false);
      t = 0;
    }
  });
});
