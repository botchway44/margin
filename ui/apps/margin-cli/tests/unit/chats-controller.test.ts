// The picker's brain (no Ink): the list, the cursor, paging near the end, the debounced filter that drops a stale answer, the cached and aborted preview,
// the transcript, the states, and that everything it does stays a GET on the allowed routes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatsError, ChatsReader } from "../../src/chats/reader.js";
import { CleanLine, CleanRow, type CleanPage, type RowPage } from "../../src/chats/clean.js";
import { PickerController, type PickerReader } from "../../src/chats/controller.js";
import { fakeChatsFetch, manyChats, msg } from "../helpers/chats-fake.js";

const URL_OK = "http://127.0.0.1:41999";
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const row = (id: string, name = id): CleanRow => CleanRow.of({ id, lastModified: 1, name, pinned: false, priv: false, workspace: "" });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function realOver(options: Parameters<typeof fakeChatsFetch>[0]): { controller: PickerController; calls: ReturnType<typeof fakeChatsFetch>["calls"] } {
  const fake = fakeChatsFetch(options);

  return { calls: fake.calls, controller: new PickerController(new ChatsReader(URL_OK, fake.fetch), { url: URL_OK }) };
}

describe("loading and the list", () => {
  it("is loading, then ready with the first page; an empty store says so", async () => {
    const { controller } = realOver({ chats: manyChats(3) });

    controller.start();
    expect(controller.getState().list).toBe("loading");
    await settle();
    expect(controller.getState().list).toBe("ready");
    expect(controller.getState().rows.map((r) => r.name)).toEqual(["chat 1", "chat 2", "chat 3"]);

    const empty = realOver({ chats: [] }).controller;

    empty.start();
    await settle();
    expect(empty.getState().list).toBe("empty");
  });

  it("an unreachable store is an error state with the store's address, and the keys still work", async () => {
    const controller = new PickerController({ messages: () => Promise.reject(new ChatsError(0, "x")), page: () => Promise.reject(new ChatsError(0, `the store at ${URL_OK} did not answer`)) }, { url: URL_OK });

    controller.start();
    await settle();
    expect(controller.getState().list).toBe("error");
    expect(controller.getState().error).toContain(URL_OK);
    controller.move(1);
    controller.quit();
    expect(controller.getState().quit).toBe(true);
  });

  it("the cursor stays inside the list; top and bottom jump", async () => {
    const { controller } = realOver({ chats: manyChats(5) });

    controller.start();
    await settle();
    controller.move(-3);
    expect(controller.getState().cursor).toBe(0);
    controller.move(99);
    expect(controller.getState().cursor).toBe(4);
    controller.top();
    expect(controller.getState().cursor).toBe(0);
    controller.bottom();
    expect(controller.getState().cursor).toBe(4);
  });
});

describe("paging", () => {
  it("asks for the next page only when the cursor is within 20 rows of the end, once", async () => {
    const { controller, calls } = realOver({ chats: manyChats(250) });

    controller.start();
    await settle();

    const lists = () => calls.filter((c) => c.path.startsWith("/api/conversations?")).length;

    expect(lists()).toBe(1);
    controller.move(70);
    await settle();
    expect(lists()).toBe(1);
    controller.move(10);
    await settle();
    expect(lists()).toBe(2);
    expect(controller.getState().rows.length).toBe(200);
    controller.move(1);
    controller.move(1);
    expect(lists()).toBe(2);
    controller.move(150);
    await settle();
    expect(controller.getState().rows.length).toBe(250);
    expect(controller.getState().hasMore).toBe(false);
  });
});

describe("a failed next page", () => {
  it("is shown (moreError), is not retried on every move, and is retried after the pause", async () => {
    const { controller, calls } = realOver({ chats: manyChats(250), failMoreWith: 500 });

    controller.start();
    await settle();
    controller.move(85);
    await settle();

    const more = () => calls.filter((c) => c.path.includes("cursor=")).length;

    expect(more()).toBe(1);
    expect(controller.getState().moreError).toContain("more broke");
    controller.move(1);
    controller.move(1);
    await settle();
    expect(more()).toBe(1);
    await vi.advanceTimersByTimeAsync(5100);
    controller.move(1);
    await settle();
    expect(more()).toBe(2);
  });
});

describe("filter", () => {
  it("shows what is typed at once, asks the store once after 200 ms, and the cursor goes to the top", async () => {
    const { controller, calls } = realOver({ chats: manyChats(60) });

    controller.start();
    await settle();
    controller.move(5);
    controller.beginFilter();
    for (const text of ["c", "ch", "chat 5"]) controller.setFilter(text);

    expect(controller.getState().filter).toBe("chat 5");
    expect(calls.filter((c) => c.path.includes("q=")).length).toBe(0);
    await vi.advanceTimersByTimeAsync(199);
    expect(calls.filter((c) => c.path.includes("q=")).length).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    await settle();
    expect(calls.filter((c) => c.path.includes("q=")).length).toBe(1);
    expect(controller.getState().rows.every((r) => r.name.includes("chat 5"))).toBe(true);
    expect(controller.getState().cursor).toBe(0);
  });

  it("a stale answer is dropped: the slow first query never overwrites the newer one", async () => {
    const answers = new Map<string, (page: RowPage) => void>();
    const reader: PickerReader = {
      messages: () => Promise.resolve({ lines: [], nextCursor: null }),
      page: (options) => new Promise<RowPage>((done) => void answers.set(options.query ?? "", done)),
    };
    const controller = new PickerController(reader, { url: URL_OK });

    controller.start();
    answers.get("")?.({ nextCursor: null, rows: [row("all")] });
    await settle();
    controller.beginFilter();
    controller.setFilter("a");
    await vi.advanceTimersByTimeAsync(250);
    controller.setFilter("ab");
    await vi.advanceTimersByTimeAsync(250);
    answers.get("ab")?.({ nextCursor: null, rows: [row("new")] });
    await settle();
    answers.get("a")?.({ nextCursor: null, rows: [row("old")] });
    await settle();
    expect(controller.getState().rows.map((r) => r.id)).toEqual(["new"]);
  });

  it("no match says so; Esc clears the filter and reloads the whole list", async () => {
    const { controller } = realOver({ chats: manyChats(4) });

    controller.start();
    await settle();
    controller.beginFilter();
    controller.setFilter("zzz");
    await vi.advanceTimersByTimeAsync(250);
    await settle();
    expect(controller.getState().list).toBe("nomatch");
    controller.clearFilter();
    await settle();
    expect(controller.getState().filter).toBe("");
    expect(controller.getState().filtering).toBe(false);
    expect(controller.getState().rows.length).toBe(4);
  });

  it("Enter in filter mode keeps the filter and goes back to moving", async () => {
    const { controller } = realOver({ chats: manyChats(4) });

    controller.start();
    await settle();
    controller.beginFilter();
    controller.setFilter("chat 2");
    controller.endFilter();
    expect(controller.getState().filtering).toBe(false);
    expect(controller.getState().filter).toBe("chat 2");
  });
});

describe("preview", () => {
  it("loads for the selected row after 150 ms, caches it, and a newer selection aborts the old request", async () => {
    const aborted: string[] = [];
    const asked: string[] = [];
    const reader: PickerReader = {
      messages: (r, options) =>
        new Promise<CleanPage>((done, fail) => {
          asked.push(r.id);
          options.signal?.addEventListener("abort", () => {
            aborted.push(r.id);
            fail(new DOMException("aborted", "AbortError"));
          });

          if (r.id === "b") done({ lines: [CleanLine.of("you", "hello")], nextCursor: null });
        }),
      page: () => Promise.resolve({ nextCursor: null, rows: [row("a"), row("b"), row("c")] }),
    };
    const controller = new PickerController(reader, { url: URL_OK });

    controller.start();
    await settle();
    await vi.advanceTimersByTimeAsync(160);
    expect(asked).toEqual(["a"]);
    controller.move(1);
    await vi.advanceTimersByTimeAsync(160);
    await settle();
    expect(aborted).toEqual(["a"]);
    expect(controller.getState().preview).toMatchObject({ kind: "ready" });
    controller.move(1);
    controller.move(-1);
    await vi.advanceTimersByTimeAsync(160);
    await settle();
    expect(asked).toEqual(["a", "b"]);
  });

  it("a failed preview is one line in the pane and the list keeps working", async () => {
    const reader: PickerReader = { messages: () => Promise.reject(new ChatsError(500, "boom")), page: () => Promise.resolve({ nextCursor: null, rows: [row("a"), row("b")] }) };
    const controller = new PickerController(reader, { url: URL_OK });

    controller.start();
    await settle();
    await vi.advanceTimersByTimeAsync(160);
    await settle();
    expect(controller.getState().preview).toEqual({ kind: "failed", message: "boom" });
    controller.move(1);
    expect(controller.getState().cursor).toBe(1);
  });

  it("with the preview off nothing is requested", async () => {
    const { controller, calls } = realOver({ chats: manyChats(3), messages: { c1: [msg("user", "x")] } });

    controller.start();
    await settle();
    controller.togglePreview();
    controller.move(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.some((c) => c.path.includes("/messages"))).toBe(false);
  });
});

describe("transcript", () => {
  it("opens the chat under the cursor, pages older messages, and goes back", async () => {
    const all = Array.from({ length: 120 }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", `m${i}`, { id: `x${i}` }));
    const { controller } = realOver({ chats: manyChats(2), messages: { c1: all } });

    controller.start();
    await settle();
    controller.openTranscript();
    await settle();

    const open = controller.getState().transcript;

    expect(open?.lines.length).toBe(50);
    expect(open?.nextCursor).not.toBeNull();
    controller.loadOlder();
    await settle();
    expect(controller.getState().transcript?.lines.length).toBe(100);
    expect(controller.getState().transcript?.lines[0]?.text).toBe("m20");
    controller.closeTranscript();
    expect(controller.getState().transcript).toBeNull();
  });
});

describe("everything it does is a read", () => {
  it("drives list, filter, scroll, preview, transcript, an error and quit: only GET, only the allowed routes, no token", async () => {
    const { controller, calls } = realOver({ chats: manyChats(300), messages: { c1: [msg("user", "hi")], c2: [msg("user", "yo")] } });

    controller.start();
    await settle();
    controller.move(90);
    await settle();
    controller.move(-40);
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    controller.openTranscript();
    await settle();
    controller.loadOlder();
    controller.closeTranscript();
    controller.beginFilter();
    controller.setFilter("chat 2");
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    controller.clearFilter();
    await settle();
    controller.quit();

    expect(calls.length).toBeGreaterThan(5);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect(calls.every((c) => /^\/api\/(conversations|workspaces|prefs)(\/|\?|$)/.test(c.path))).toBe(true);
    expect(calls.some((c) => c.path.includes("ui-token") || c.headers["x-margin-ui"] !== undefined)).toBe(false);
  });
});
