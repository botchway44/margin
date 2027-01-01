// What the chat screen shows, and how one event changes it. Pure: the clock is a parameter. The only input is a `CleanView` (all strings already cleaned),
// so the state never holds raw event text.
import { answerText, stoppedNotice } from "../event-view.js";
import type { CleanView } from "./clean-view.js";

export type CardStatus = "running" | "ok" | "failed" | "refused";

export interface ToolCard {
  kind: "tool";
  id: string;
  name: string;
  /** the one most useful argument (a path, a query, a pattern, or the shell command), one line */
  detail: string;
  shell: boolean;
  status: CardStatus;
  startedAt: number;
  durationMs: number | null;
  /** the shell event's facts, kept until the tool result closes the card */
  refusal: string | null;
  exit: string | null;
}

export type Item =
  | { kind: "you"; text: string }
  | { kind: "answer"; text: string }
  | { kind: "notice"; text: string; level: "info" | "warn" | "error" }
  | ToolCard;

/** A shell command waiting for the person. `armed` turns true only after every page was shown and a quiet period passed with no key: a key before that is dropped. */
export interface Approval {
  id: number;
  command: string;
  folder: string;
  flagged: string | null;
  timeoutSec: number;
  armed: boolean;
  /** the card is cut into this many pages on this terminal; `page` is the one shown */
  pages: number;
  page: number;
  /** the pages that stayed drawn long enough to be read; the keys wait for all of them */
  seen: number[];
  /** the terminal is too small to draw the card (or it was measured taller than the window): no key but n and Esc counts */
  blocked: boolean;
  /** `a` was pressed once: a second press confirms "this command, for the rest of the turn" */
  confirm: boolean;
  /** the question is about an ask-first attached folder (a file tool), not a shell command: the card says so */
  ofFolder?: boolean;
}

export interface Facts {
  /** the shared words the header shows: from the flags and the events, never invented */
  windowTokens: number | null;
  /** tokens of the last model step (prompt + generated, as the answer event reports them) */
  lastStepTokens: number | null;
  /** how long the last turn took, from the answer event */
  lastTurnMs: number | null;
}

export interface ChatState {
  items: Item[];
  running: boolean;
  turnStartedAt: number | null;
  approval: Approval | null;
  facts: Facts;
  lastAnswer: string | null;
  turns: number;
  /** bumped by /clear and Ctrl-L so the screen starts its transcript again */
  epoch: number;
}

export function initialState(): ChatState {
  return { approval: null, epoch: 0, facts: { lastStepTokens: null, lastTurnMs: null, windowTokens: null }, items: [], lastAnswer: null, running: false, turnStartedAt: null, turns: 0 };
}

function closeCard(card: ToolCard, now: number): ToolCard {
  const refused = card.refusal !== null;
  const failed = card.exit !== null && card.exit !== "0" && card.exit !== "null" && card.exit !== "undefined";

  return { ...card, durationMs: now - card.startedAt, status: refused ? "refused" : failed ? "failed" : "ok" };
}

/** Applies one event to the state. */
export function applyView(state: ChatState, clean: CleanView, now: number): ChatState {
  const view = clean.view;

  switch (view.kind) {
    case "text":
      return { ...state, items: [...state.items, { kind: "notice", level: "info", text: view.text }] };
    case "run_end": {
      const note = stoppedNotice(view.exit, view.turns);

      return note === null ? state : { ...state, items: [...state.items, { kind: "notice", level: "warn", text: note }] };
    }
    case "answer": {
      const text = answerText(view);

      if (text === null) return state;

      const tokens = (view.promptN ?? 0) + (view.predictedN ?? 0);
      const facts: Facts = { ...state.facts, lastStepTokens: tokens > 0 ? tokens : state.facts.lastStepTokens, lastTurnMs: view.ms ?? state.facts.lastTurnMs };

      return { ...state, facts, items: [...state.items, { kind: "answer", text }], lastAnswer: text };
    }
    case "tool_call": {
      const card: ToolCard = { detail: view.detail, durationMs: null, exit: null, id: view.id, kind: "tool", name: view.name, refusal: null, shell: view.shell, startedAt: now, status: "running" };

      return { ...state, items: [...state.items, card] };
    }
    case "shell":
      return { ...state, items: state.items.map((item) => (item.kind === "tool" && item.id === view.id ? { ...item, exit: view.exitCode, refusal: view.refusal } : item)) };
    case "tool_result":
      return {
        ...state,
        items: state.items.map((item) => {
          if (item.kind !== "tool" || item.id !== view.id) return item;

          const closed = closeCard(item, now);

          return view.refused ? { ...closed, status: "refused" } : view.isError && closed.status === "ok" ? { ...closed, status: "failed" } : closed;
        }),
      };
    case "run_start": {
      const notes: Item[] = view.warnings.map((text): Item => ({ kind: "notice", level: "warn", text }));
      const facts: Facts = { ...state.facts, windowTokens: view.windowTokens ?? state.facts.windowTokens };

      return { ...state, facts, items: [...state.items, ...notes] };
    }
    case "error":
      return { ...state, items: [...state.items, { kind: "notice", level: "error", text: view.message }] };
    case "approval_request":
      return { ...state, approval: { armed: false, command: view.command, blocked: false, confirm: false, page: 0, pages: 1, seen: [], flagged: view.flagged, folder: view.folder, id: view.id, ...(view.ofFolder ? { ofFolder: true } : {}), timeoutSec: view.timeoutSec } };
    case "approval_answer":
      return { ...state, approval: null };
    default:
      return state;
  }
}

/** The turn is over (or was stopped): a card still running is closed as failed, so nothing keeps a spinner. */
export function endTurn(state: ChatState, now: number): ChatState {
  const items = state.items.map((item): Item => (item.kind === "tool" && item.status === "running" ? { ...item, durationMs: now - item.startedAt, status: "failed" } : item));

  return { ...state, approval: null, items, running: false, turnStartedAt: null };
}
