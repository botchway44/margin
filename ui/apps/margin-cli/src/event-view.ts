// One event line (the JSON `ask` prints) as a typed view item. The plain chat (`chat.ts`) and the interactive one (`tui/`) both read events through this
// function, so they show the same facts. Pure: no terminal, no clock. The strings are RAW (whatever the model or a tool wrote); the plain loop prints them as
// it always did, and the interactive screen cleans every one (`tui/clean-text.ts`) before it draws.
import { asNumber, isRecord, tryParseJson, type JsonObject, type JsonValue } from "./json.js";

export type EventView =
  | { kind: "text"; text: string }
  | { kind: "run_end"; exit: string; turns: number }
  | { kind: "answer"; exit: string; final: boolean; text: string; promptN: number | null; predictedN: number | null; ms: number | null }
  | { kind: "tool_call"; id: string; name: string; detail: string; shell: boolean }
  | { kind: "tool_result"; id: string; name: string; isError: boolean; refused: boolean }
  | { kind: "shell"; id: string; refusal: string | null; exitCode: string }
  | { kind: "run_start"; warnings: string[]; windowTokens: number | null; modelUrl: string | null }
  | { kind: "error"; message: string }
  | { kind: "approval_request"; id: number; command: string; folder: string; flagged: string | null; timeoutSec: number; ofFolder?: boolean }
  | { kind: "approval_answer"; id: number; decision: string; by: string }
  | { kind: "request" }
  | { kind: "first_token" };

const str = (value: JsonValue | undefined, fallback: string): string => String(value ?? fallback);
const orNull = (value: number | undefined): number | null => value ?? null;

function toolCall(event: JsonObject): EventView {
  const name = str(event.name, "tool");
  const parsed = tryParseJson(str(event.arguments, "{}"));
  const args: JsonObject = parsed !== null && isRecord(parsed) ? parsed : {};
  const shell = name === "exec_shell_command";
  const detail = shell ? str(args.command, "") : str(args.path ?? args.query ?? args.pattern, "");

  return { detail, id: str(event.id, ""), kind: "tool_call", name, shell };
}

function runStart(event: JsonObject): EventView {
  const window = event.window;
  const model = event.model;

  return {
    kind: "run_start",
    modelUrl: isRecord(model) && typeof model.url === "string" ? model.url : null,
    warnings: Array.isArray(event.warnings) ? event.warnings.map((w) => String(w)) : [],
    windowTokens: isRecord(window) ? orNull(asNumber(window.tokens)) : null,
  };
}

/** An `info` event: a notice the person should read (the app moved the chat on) is text; the first-token mark is for the status; every other info stays silent. */
function infoView(event: JsonObject): EventView | null {
  const data = event.data;

  if (!isRecord(data)) return null;
  if (data.firstToken === true) return { kind: "first_token" };

  return typeof data.notice === "string" ? { kind: "text", text: data.notice } : null;
}

/** The view of one line of `ask`'s output, or null when the line is not worth showing (a request, a compaction, a final `run_end` ...). A line that is not JSON is text. */
export function parseEventLine(line: string): EventView | null {
  const event = tryParseJson(line);

  if (event === null) return line.trim() === "" ? null : { kind: "text", text: line };
  if (!isRecord(event)) return null;

  switch (event.event) {
    case "answer":
      return { exit: str(event.exit, "complete"), final: event.final !== false, kind: "answer", ms: orNull(asNumber(event.ms)), predictedN: orNull(asNumber(event.predictedN)), promptN: orNull(asNumber(event.promptN)), text: str(event.text, "") };
    case "run_end":
      return { exit: str(event.exit, ""), kind: "run_end", turns: asNumber(event.turns) ?? 0 };
    case "tool_call":
      return toolCall(event);
    case "tool_result":
      return { id: str(event.id, ""), isError: event.isError === true, kind: "tool_result", name: str(event.name, "tool"), refused: event.refused === true };
    case "shell":
      return { exitCode: String(event.exitCode), id: str(event.id, ""), kind: "shell", refusal: event.refusal ? String(event.refusal) : null };
    case "run_start":
      return runStart(event);
    case "error":
      return { kind: "error", message: str(event.message, JSON.stringify(event)) };
    case "approval_request":
      return {
        command: str(event.command, ""),
        flagged: typeof event.flagged === "string" ? event.flagged : null,
        folder: str(event.folder, ""),
        id: asNumber(event.id) ?? 0,
        kind: "approval_request",
        ...(event.kind === "folder" ? { ofFolder: true } : {}),
        timeoutSec: asNumber(event.timeoutSec) ?? 0,
      };
    case "request":
      return { kind: "request" };
    case "info":
      return infoView(event);
    case "approval_answer":
      return { by: str(event.by, ""), decision: str(event.decision, ""), id: asNumber(event.id) ?? 0, kind: "approval_answer" };
    default:
      return null;
  }
}

/** Exits whose non-final text is not an answer (a preamble before a guard's stop, or nothing): hidden. After an abort or error the partial text is shown, marked. */
const GUARD_EXITS = new Set(["loop", "stalled", "turn_limit"]);

/** The text an answer view shows, or null to show nothing. Non-final text after an abort or error is marked "(cut off)". */
export function answerText(view: Extract<EventView, { kind: "answer" }>): string | null {
  if (view.final) return view.text.trim();
  if (GUARD_EXITS.has(view.exit) || view.text.trim() === "") return null;

  return `${view.text.trim()} (cut off)`;
}

/** The words for a run the guards ended (the app's own for a repeated call), or null for any other exit. */
export function stoppedNotice(exit: string, turns = 0): string | null {
  if (exit === "turn_limit") return `Stopped after ${turns} turns. Send a message to continue.`;
  if (exit === "loop") return "Stopped: the model kept repeating the same call. Send a message to steer it.";
  if (exit === "stalled") return "Stopped: the model kept getting results it had already seen. Send a message to steer it.";

  return null;
}

/** What the plain chat prints for a view item: the same lines it has always printed. */
export function plainLine(view: EventView): string | null {
  switch (view.kind) {
    case "text":
      return view.text;
    case "answer": {
      const text = answerText(view);

      return text === null ? null : `\n${text}\n`;
    }
    case "run_end":
      return stoppedNotice(view.exit, view.turns);
    case "tool_call":
      return `  · ${view.shell ? "$" : view.name} ${view.detail.replace(/\s+/g, " ").slice(0, 160)}`;
    case "shell":
      return view.refusal !== null ? `    refused: ${view.refusal}` : `    exit ${view.exitCode}`;
    case "run_start":
      return view.warnings.length > 0 ? `  ! ${view.warnings.join("\n  ! ")}` : null;
    case "error":
      return `  error: ${view.message}`;
    default:
      return null;
  }
}

