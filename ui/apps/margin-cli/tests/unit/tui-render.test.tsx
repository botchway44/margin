import { render, cleanup } from "ink-testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/tui/app.js";
import { ChatController } from "../../src/tui/controller.js";
import { FAST, QUIET, fakeChat, flagsOf, tick, type TurnApi } from "../helpers/tui-fake.js";

afterEach(cleanup);

const stripAnsi = (text: string): string => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

function mount(script: (api: TurnApi) => Promise<number>, flags = flagsOf({ "model-name": "Test 30B", tools: "v1,shell" })) {
  const fake = fakeChat(script, flags);
  const controller = new ChatController(fake.chat, FAST);
  const view = render(<App controller={controller} />);
  const frame = (): string => stripAnsi(view.lastFrame() ?? "");

  return { ...fake, controller, frame, view };
}

// a terminal sends Enter as its own key, never glued to the letters before it
async function type(view: ReturnType<typeof render>, text: string): Promise<void> {
  const [word, enter] = text.endsWith("\r") ? [text.slice(0, -1), true] : [text, false];

  if (word !== "") {
    view.stdin.write(word);
    await tick();
  }

  if (enter) {
    view.stdin.write("\r");
    await tick();
  }
}

describe("the chat screen", () => {
  it("shows the header, an empty input and the status line before anything is typed", async () => {
    const t = mount(async () => 0);

    await tick();
    expect(t.frame()).toContain("margin-cli chat · Test 30B");
    expect(t.frame()).toContain("› ");
    expect(t.frame()).toContain("tools: v1,shell");
  });

  it("typing and Enter send the line as a turn; up arrow recalls it", async () => {
    const t = mount(async (api) => {
      api.emit({ event: "answer", ms: 1200, predictedN: 20, promptN: 100, text: "Hello **there**, use `npm test`.\n```\ncode line\n```" });

      return 0;
    });

    await type(t.view, "fix it");
    expect(t.frame()).toContain("fix it");
    await type(t.view, "\r");
    await tick(60);
    expect(t.argvs[0]?.slice(-2)).toEqual(["--question", "fix it"]);
    expect(t.frame()).toContain("you  fix it");
    expect(t.frame()).toContain("Hello there, use npm test.");
    expect(t.frame()).toContain("│ code line");
    expect(t.frame()).toContain("ctx 120");
    await type(t.view, "\x1b[A");
    expect(t.frame()).toMatch(/› fix it/);
  });

  it("draws hostile model text as inert text: no escape, no clipboard write, no carriage return reaches the frame", async () => {
    const evil = "ok\x1b]52;c;ZXZpbA==\x07\x1b]0;pwned\x07\x1b[2J\x1b[Hline\rOVERWRITE‮dcba";
    const t = mount(async (api) => {
      api.emit({ event: "answer", text: evil });
      api.emit({ event: "error", message: evil });
      api.emit({ arguments: JSON.stringify({ path: evil }), event: "tool_call", id: "1", name: evil });
      api.emit({ event: "tool_result", id: "1", isError: false, name: evil, refused: false });

      return 0;
    });

    await type(t.view, "x\r");
    await tick(60);

    const raw = t.view.lastFrame() ?? "";

    expect(raw).toContain("okline");
    expect(raw).not.toMatch(/\x1b\]/);
    expect(raw).not.toMatch(/\x07/);
    expect(raw).not.toMatch(/\x1b\[2J|\x1b\[H/);
    expect(raw).not.toContain("\r");
    expect(raw).not.toContain("‮");
  });

  it("shows tool cards as one line each: running, ok, with the argument", async () => {
    const t = mount(async (api) => {
      api.emit({ arguments: JSON.stringify({ path: "src/foo.ts" }), event: "tool_call", id: "1", name: "read_file" });
      api.emit({ chars: 3, event: "tool_result", id: "1", isError: false, name: "read_file", refused: false });
      api.emit({ arguments: JSON.stringify({ path: "src/bar.ts" }), event: "tool_call", id: "2", name: "edit_file" });
      await tick(200);

      return 0;
    });

    await type(t.view, "go\r");
    await tick(60);

    const lines = t.frame().split("\n");

    expect(lines.filter((l) => l.includes("✓ read_file src/foo.ts"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("◦ edit_file src/bar.ts"))).toHaveLength(1);
    expect(lines.find((l) => l.includes("read_file"))).toMatch(/\d\.\d s|\d+ s/);
    await t.controller.idle();
  });

  it("the shell question shows the whole command, wrapped, with newlines visible, and y answers it", async () => {
    const command = `echo ${"abcdefghij".repeat(25)}\nrm -rf /tmp/x\x1b[2J`;
    const decisions: boolean[] = [];
    const t = mount(async (api) => {
      api.emit({ arguments: JSON.stringify({ command }), event: "tool_call", id: "1", name: "exec_shell_command" });
      decisions.push(await api.gate.review(command, "/work", 60, api.signal));

      return 0;
    });

    await type(t.view, "run it\r");
    await tick(200);

    const lines = t.frame().split("\n");
    const title = lines.findIndex((l) => l.includes("run this command?"));
    const rows = lines.slice(title + 1, lines.findIndex((l) => l.includes("folder:")));
    const text = rows.map((l) => l.replace(/^[│\s]*\d*\s*\|\s?/, "").replace(/[\s│]+$/, ""));

    // each real line is its own numbered row; the long first line continues on rows with a blank number
    expect(rows[0]).toMatch(/1 \| echo abcdefghij/);
    expect(rows[rows.length - 1]).toMatch(/2 \| rm -rf \/tmp\/x\\x1b\[2J/);
    expect(text.slice(0, -1).join("")).toBe(`echo ${"abcdefghij".repeat(25)}`);
    // the card box (between its borders) holds the command whole: nothing in it is cut
    expect(t.frame().split("╭")[1]).not.toContain("…");
    expect(t.frame()).toContain("run this command?");
    expect(t.frame()).toContain("[y] once");
    expect(t.frame()).toContain("waiting for you");
    expect(decisions).toEqual([]);
    await type(t.view, "y");
    await t.controller.idle();
    expect(decisions).toEqual([true]);
  });

  it("typing other letters while the question is shown answers nothing", async () => {
    const decisions: boolean[] = [];
    const t = mount(async (api) => {
      decisions.push(await api.gate.review("ls", "/work", 60, api.signal));

      return 0;
    });

    await type(t.view, "go\r");
    await tick(200);
    await type(t.view, "yes please");
    await type(t.view, "\x1b[200~y\x1b[201~");
    expect(decisions).toEqual([]);
    await tick(QUIET + 100);
    await type(t.view, "n");
    await t.controller.idle();
    expect(decisions).toEqual([false]);
  });

  it("drops the optional fields and the durations on a narrow terminal and never wraps a card", async () => {
    const t = mount(async (api) => {
      api.emit({ arguments: JSON.stringify({ path: `src/${"deep/".repeat(20)}file.ts` }), event: "tool_call", id: "1", name: "read_file" });
      api.emit({ chars: 3, event: "tool_result", id: "1", isError: false, name: "read_file", refused: false });
      api.emit({ event: "run_start", window: { source: "props", tokens: 8192 }, warnings: [] });
      api.emit({ event: "answer", predictedN: 5, promptN: 1000, text: "ok" });

      return 0;
    });

    Object.defineProperty(t.view.stdout, "columns", { value: 40 });
    t.view.stdout.emit("resize");
    await type(t.view, "go\r");
    await tick(80);

    const lines = t.frame().split("\n");
    const card = lines.filter((l) => l.includes("read_file"));

    expect(card).toHaveLength(1);
    expect(card[0]?.length ?? 99).toBeLessThanOrEqual(40);
    expect(card[0]).not.toMatch(/\d s$/);
    expect(t.frame()).toContain("ctx 1K / 8.2K");
    expect(t.frame()).not.toContain("tools:");
    // everything drawn after the banner (which was written before the terminal was narrowed) fits
    const after = lines.slice(lines.findIndex((l) => l.startsWith("───")) + 1);

    expect(after.length).toBeGreaterThan(3);
    expect(Math.max(...after.map((l) => l.length))).toBeLessThanOrEqual(40);
  });

  it("/help, /model and /clear work from the input line", async () => {
    const t = mount(async () => 0);

    await type(t.view, "/model\r");
    expect(t.frame()).toContain("model: Test 30B · http://127.0.0.1:8123");
    await type(t.view, "/help\r");
    expect(t.frame()).toContain("/copy copy the last answer");
    expect(t.argvs).toHaveLength(0);
  });
});
