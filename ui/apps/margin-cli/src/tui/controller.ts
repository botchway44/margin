// The brain of the chat screen, with no Ink in it (so tests drive it with scripted events and a fake runner). It owns the state, runs one `ask` turn at a time
// through `ChatDeps.runTurn`, and turns events into state through the cleaner (`clean-view.ts`) and the reducer (`state.ts`).
//
// Approvals: an `approval_request` event only shows the card. The answer reaches the gate through `KeyReader.press`, and `pressApprovalKey` (called by the
// keyboard handler only) is the ONLY caller. Nothing that came from an event, a model message, a tool result or a chat title can call it.
import { EXIT } from "../cli.js";
import type { ChatDeps } from "../chat.js";
import { MODEL_DEFAULT, askBase } from "../chat-base.js";
import { parseEventLine, type EventView } from "../event-view.js";
import { cleanText } from "./clean-text.js";
import { cleanView } from "./clean-view.js";
import { copyToClipboard, type CopyResult } from "./clipboard.js";
import { KeyReader } from "./key-reader.js";
import { runSlash } from "./slash.js";
import { applyView, endTurn, initialState, type ChatState, type Item } from "./state.js";

/** the keys that answer a shell question; `a` is "always this command" (the grant the typed `r` gives today), `esc` is no */
export type ApprovalKey = "y" | "a" | "n" | "esc";
const KEY_LINE: Record<ApprovalKey, string> = { a: "r", esc: "n", n: "n", y: "y" };
const QUIT_WINDOW_MS = 2000;
/** how long no key may be pressed, after the whole command is on screen, before a key can answer */
const QUIET_MS = 400;

export interface ControllerOptions {
  now?: () => number;
  copy?: (text: string) => CopyResult;
  onQuit?: () => void;
  /** the quiet period before keys count (tests shorten it) */
  quietMs?: number;
}

export class ChatController {
  readonly keys = new KeyReader();
  readonly modelUrl: string;
  readonly modelName: string | null;
  readonly folder: string;
  readonly tools: string;
  private state: ChatState = initialState();
  private readonly listeners = new Set<() => void>();
  private conv: string;
  private convCount = 0;
  private abort: AbortController | null = null;
  private stopping = false;
  private lastInterrupt = -Infinity;
  private pending = "";
  private quietTimer: NodeJS.Timeout | null = null;
  private laidOut: number | null = null;
  private expected: number | null = null;
  private turnDone: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly copy: (text: string) => CopyResult;

  constructor(private readonly chat: ChatDeps, private readonly options: ControllerOptions = {}) {
    const { flags } = chat;

    this.now = options.now ?? Date.now;
    this.copy = options.copy ?? ((text) => copyToClipboard(text));
    this.modelUrl = cleanText(flags.string("model") ?? MODEL_DEFAULT);
    this.modelName = flags.string("model-name") === undefined ? null : cleanText(flags.string("model-name") ?? "");
    this.conv = cleanText(flags.string("conv") ?? `chat-${Date.now().toString(36)}`);
    this.tools = cleanText(flags.string("tools") ?? "v1");
    this.folder = cleanText(flags.string("folder") ?? (flags.boolean("no-cwd") ? "(none: the chat's own folder)" : "(the folder margin-cli was started in)"));
  }

  // --- state for the screen (a React external store) ---
  getState = (): ChatState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => void this.listeners.delete(listener);
  };

  private set(next: ChatState): void {
    this.state = next;

    for (const listener of this.listeners) listener();
  }

  private push(...items: Item[]): void {
    this.set({ ...this.state, items: [...this.state.items, ...items] });
  }

  private notice(text: string, level: "info" | "warn" | "error" = "info"): void {
    this.push({ kind: "notice", level, text: cleanText(text) });
  }

  get chatId(): string {
    return this.conv;
  }

  get approvalMode(): string {
    return this.chat.flags.string("shell-approval") ?? "ask";
  }

  /** the first line of the screen: what this chat is */
  banner(): string {
    const shared = this.modelUrl.includes(":8123") ? " (the shared live model: a turn holds its slot)" : "";

    return `margin-cli chat · ${this.modelName ?? this.modelUrl}${shared} · chat ${this.conv} · /help for commands`;
  }

  // --- keys ---
  /** Called by the keyboard handler for a real keypress. False when no question is waiting or it is not armed yet (the key is dropped). */
  pressApprovalKey(key: ApprovalKey): boolean {
    const approval = this.state.approval;

    if (approval === null || !approval.armed) return false;

    return this.keys.press(KEY_LINE[key], approval.id);
  }

  private setApproval(patch: Partial<NonNullable<ChatState["approval"]>>): void {
    const approval = this.state.approval;

    if (approval !== null) this.set({ ...this.state, approval: { ...approval, ...patch } });
  }

  private stopQuiet(): void {
    if (this.quietTimer !== null) clearTimeout(this.quietTimer);

    this.quietTimer = null;
  }

  /** (Re)starts the quiet wait, when the whole command has been shown and the keys are not yet armed. */
  private startQuiet(): void {
    const approval = this.state.approval;

    this.stopQuiet();

    if (approval === null || approval.armed || approval.furthest < approval.pages - 1) return;

    const id = approval.id;

    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;

      if (this.state.approval?.id === id) this.setApproval({ armed: true });
    }, this.options.quietMs ?? QUIET_MS);
  }

  /** The card of question `id` is on screen, cut into `pages` pages on this terminal (one page when it fits). */
  layoutApproval(id: number, pages: number): void {
    const approval = this.state.approval;

    if (approval === null || approval.id !== id || (this.laidOut === id && approval.pages === pages)) return;

    this.laidOut = id;
    this.stopQuiet();
    this.setApproval({ armed: false, furthest: 0, page: 0, pages });
    this.startQuiet();
  }

  /** Shows the next (+1) or earlier (-1) page of the command. */
  turnPage(delta: number): void {
    const approval = this.state.approval;

    if (approval === null) return;

    const page = Math.min(approval.pages - 1, Math.max(0, approval.page + delta));

    this.setApproval({ furthest: Math.max(approval.furthest, page), page });
    this.startQuiet();
  }

  /** Any key pressed while a question waits: until the keys are armed it only restarts the quiet wait (and is dropped). */
  noteKey(): void {
    if (this.quietTimer !== null) this.startQuiet();
  }

  /** The input stream ended or closed: a waiting question is refused and the screen quits (nobody is left to answer). */
  watchInput(stream: NodeJS.ReadableStream): void {
    const closed = (): void => {
      this.keys.close();
      this.quit();
    };

    stream.once("end", closed);
    stream.once("close", closed);
  }

  /** Ctrl-C: the first press stops a running turn, a second (within two seconds, or while it is still stopping) quits. */
  interrupt(): "stopped" | "hint" | "quit" {
    const at = this.now();

    if (this.state.running && !this.stopping) {
      this.stopping = true;
      this.lastInterrupt = at;
      this.abort?.abort();

      return "stopped";
    }

    if (this.state.running || at - this.lastInterrupt <= QUIT_WINDOW_MS) {
      this.quit();

      return "quit";
    }

    this.lastInterrupt = at;
    this.notice("press Ctrl-C again to quit");

    return "hint";
  }

  quit(): void {
    this.abort?.abort();
    this.options.onQuit?.();
  }

  redraw(): void {
    this.set({ ...this.state, epoch: this.state.epoch + 1 });
  }

  /** resolves when the running turn (if any) has ended */
  idle(): Promise<void> {
    return this.turnDone;
  }

  get turnCount(): number {
    return this.state.turns;
  }

  // --- lines ---
  submit(line: string): void {
    const text = line.trim();

    if (text === "" || this.state.running) return;

    const info = { approval: this.approvalMode, conv: this.conv, folder: this.folder, model: this.modelUrl, tools: this.tools, turns: this.state.turns };
    const result = runSlash(text, info, this.modelName);

    switch (result.kind) {
      case "quit":
        return this.quit();
      case "notice":
        return this.notice(result.text);
      case "clear":
        return this.set({ ...initialState(), epoch: this.state.epoch + 1, facts: this.state.facts, lastAnswer: this.state.lastAnswer, turns: this.state.turns });
      case "new":
        this.convCount += 1;
        this.conv = cleanText(`${this.chat.flags.string("conv") ?? "chat"}-${this.convCount + 1}-${Date.now().toString(36)}`);

        return this.notice(`new chat ${this.conv}`);
      case "copy": {
        const answer = this.state.lastAnswer;

        if (answer === null) return this.notice("nothing to copy yet");

        const done = this.copy(answer);

        return this.notice(done.ok ? `copied the last answer (${done.tool})` : "no clipboard program found (pbcopy, wl-copy or xclip): not copied");
      }
      case "send":
        this.turnDone = this.runTurn(text);
    }
  }

  private onChunk(chunk: string): void {
    this.pending += chunk;

    let at = this.pending.indexOf("\n");

    while (at >= 0) {
      const view = parseEventLine(this.pending.slice(0, at));

      this.pending = this.pending.slice(at + 1);
      at = this.pending.indexOf("\n");

      if (view !== null) this.apply(view);
    }
  }

  private apply(view: EventView): void {
    this.set(applyView(this.state, cleanView(view), this.now()));

    const approval = this.state.approval;

    if (approval === null) {
      this.stopQuiet();
      this.expected = null;
    } else if (approval.id !== this.expected) {
      // a new question: its keys are bound to it
      this.expected = approval.id;
      this.laidOut = null;
      this.stopQuiet();
      this.keys.expect(approval.id);
    }
  }

  private async runTurn(text: string): Promise<void> {
    if (this.chat.runTurnWith === undefined) return this.notice("this build cannot run a turn here", "error");

    const abort = new AbortController();
    const started = this.now();
    const base = askBase(this.chat.flags, this.chat.storeUrl, this.chat.flags.string("model") ?? MODEL_DEFAULT, this.approvalMode);

    this.abort = abort;
    this.stopping = false;
    this.pending = "";
    this.set({ ...this.state, items: [...this.state.items, { kind: "you", text: cleanText(text) }], running: true, turnStartedAt: started, turns: this.state.turns + 1 });

    const firstItem = this.state.items.length;
    const run = this.chat.runTurnWith?.bind(this.chat);

    let code: number = EXIT.failed;

    try {
      code = await run?.(
        ["ask", ...base, "--conv", this.conv, "--question", text],
        (chunk) => this.onChunk(chunk),
        this.keys,
        // the approval prompt text of the typed channel is for a plain terminal: the card replaces it
        (message) => {
          if (this.state.approval === null && message.trim() !== "") this.notice(message.trim(), "warn");
        },
        abort.signal,
      ) ?? EXIT.failed;
    } catch (error) {
      this.notice(error instanceof Error ? error.message : "the turn failed", "error");
    }

    const ended = this.now();
    const calls = this.state.items.slice(firstItem).filter((item) => item.kind === "tool").length;

    this.stopQuiet();
    this.expected = null;
    this.set(endTurn(this.state, ended));

    if (this.stopping) this.notice("stopped");
    else if (code !== EXIT.ok && code !== EXIT.compactionFailed) this.notice(`turn ended with exit ${code}`, "warn");

    this.notice(`(${Math.max(0, Math.round((ended - started) / 1000))}s · ${calls} tool call${calls === 1 ? "" : "s"})`);
    this.abort = null;
    this.stopping = false;
  }
}
