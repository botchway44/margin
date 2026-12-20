// C-491: in the picker Enter CONTINUES the chat under the cursor (the picker hands its id back and quits), and the read-only transcript is on `o`.
import { render, cleanup } from "ink-testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { ChatsApp } from "../../src/chats/picker.js";
import { PickerController } from "../../src/chats/controller.js";
import { ChatsReader } from "../../src/chats/reader.js";
import { fakeChatsFetch, manyChats, msg, type FakeOptions } from "../helpers/chats-fake.js";

afterEach(cleanup);

const URL_OK = "http://127.0.0.1:41999";
const tick = (ms = 25): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const stripCsi = (text: string): string => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

function mount(options: FakeOptions, columns = 100) {
  const fake = fakeChatsFetch(options);
  const controller = new PickerController(new ChatsReader(URL_OK, fake.fetch), { previewOn: false, url: URL_OK });
  const view = render(<ChatsApp controller={controller} />);

  Object.defineProperty(view.stdout, "rows", { configurable: true, value: 24 });
  Object.defineProperty(view.stdout, "columns", { configurable: true, value: columns });
  view.stdout.emit("resize");
  controller.start();

  return { calls: fake.calls, controller, frame: () => stripCsi(view.lastFrame() ?? ""), view };
}

const MESSAGES = { c1: [msg("user", "hello one")], c2: [msg("user", "hello two")], c3: [msg("user", "hello three")] };

describe("Enter continues the chat", () => {
  it("returns the id of the chat under the cursor and quits the picker; the transcript is not opened", async () => {
    const t = mount({ chats: manyChats(3), messages: MESSAGES });

    await tick(60);
    t.view.stdin.write("j");
    await tick();
    t.view.stdin.write("\r");
    await tick(60);
    expect(t.controller.getState().chosen).toBe("c2");
    expect(t.controller.getState().quit).toBe(true);
    expect(t.controller.getState().transcript).toBeNull();
  });

  it("a private chat is continuable", async () => {
    const t = mount({ chats: manyChats(2), messages: MESSAGES, prefs: ["c1"] });

    await tick(60);
    t.view.stdin.write("\r");
    await tick(60);
    expect(t.controller.getState().chosen).toBe("c1");
  });

  it("with an empty list, or while the list is still loading, Enter does nothing", async () => {
    const empty = mount({ chats: [] });

    await tick(60);
    empty.view.stdin.write("\r");
    await tick(60);
    expect(empty.controller.getState().chosen).toBeNull();
    expect(empty.controller.getState().quit).toBe(false);
    cleanup();

    const loading = mount({ chats: manyChats(2) });

    loading.view.stdin.write("\r");
    await tick(5);
    expect(loading.controller.getState().chosen).toBeNull();
    expect(loading.controller.getState().quit).toBe(false);
  });

  it("a chat whose id the reader would not put in a request cannot be opened: the picker says so and stays", async () => {
    const t = mount({ chats: [{ id: "a/b", lastModified: 5, name: "odd id" }] });

    await tick(60);
    t.view.stdin.write("\r");
    await tick(60);
    expect(t.controller.getState().chosen).toBeNull();
    expect(t.controller.getState().quit).toBe(false);
    expect(t.frame()).toContain("cannot be opened");
  });

  it("Enter while the filter is being typed only keeps the filter (it does not continue anything)", async () => {
    const t = mount({ chats: manyChats(3), messages: MESSAGES });

    await tick(60);
    t.view.stdin.write("/");
    await tick();
    t.view.stdin.write("chat");
    await tick(300);
    t.view.stdin.write("\r");
    await tick(60);
    expect(t.controller.getState().filtering).toBe(false);
    expect(t.controller.getState().chosen).toBeNull();
  });

  it("a chunk of several keys that is not one repeated movement key is ignored, Enter or not (the paste rule is unchanged)", async () => {
    const t = mount({ chats: manyChats(3), messages: MESSAGES });

    await tick(60);
    t.view.stdin.write("j\r");
    await tick(60);
    t.view.stdin.write("\r\r");
    await tick(60);
    expect(t.controller.getState().chosen).toBeNull();
    expect(t.controller.getState().cursor).toBe(0);
    t.view.stdin.write("jj");
    await tick(60);
    t.view.stdin.write("\r");
    await tick(60);
    expect(t.controller.getState().chosen).toBe("c3");
  });
});

describe("o reads the chat (the old Enter)", () => {
  it("opens the read-only transcript, and Esc goes back to the list", async () => {
    const t = mount({ chats: manyChats(3), messages: MESSAGES });

    await tick(60);
    t.view.stdin.write("j");
    await tick();
    t.view.stdin.write("o");
    await tick(200);
    expect(t.controller.getState().transcript?.row.id).toBe("c2");
    expect(t.frame()).toContain("hello two");
    expect(t.controller.getState().chosen).toBeNull();
    t.view.stdin.write("\x1b");
    await tick(100);
    expect(t.controller.getState().transcript).toBeNull();
  });

  it("is a letter in the filter while typing (it does not open anything)", async () => {
    const t = mount({ chats: manyChats(3), messages: MESSAGES });

    await tick(60);
    t.view.stdin.write("/");
    await tick();
    t.view.stdin.write("o");
    await tick(60);
    expect(t.controller.getState().transcript).toBeNull();
    expect(t.controller.getState().filter).toBe("o");
  });
});

describe("the words", () => {
  it("the footer says Enter continues and o reads, at a wide and a narrow width", async () => {
    const wide = mount({ chats: manyChats(2) }, 100);

    await tick(60);
    expect(wide.frame()).toContain("Enter continue");
    expect(wide.frame()).toContain("o read");
    expect(wide.frame()).not.toContain("Enter read");
    cleanup();

    const narrow = mount({ chats: manyChats(2) }, 50);

    await tick(60);
    expect(narrow.frame()).toContain("Enter continue");
    expect(narrow.frame()).not.toContain("Enter read");
  });

  it("the help popup lists both keys", async () => {
    const t = mount({ chats: manyChats(2) });

    await tick(60);
    t.view.stdin.write("h");
    await tick(60);
    expect(t.frame()).toMatch(/Enter\s+continue this chat/);
    expect(t.frame()).toMatch(/o\s+read the chat/);
  });
});
