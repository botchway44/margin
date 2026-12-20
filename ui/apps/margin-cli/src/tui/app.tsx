// The chat screen. Layout: a banner and the finished items go to the terminal's own scrollback (Ink's <Static>, written once and never redrawn); below them
// the part that changes: the running tool cards, the thinking line, the shell question, the status line and the input.
// Keys are read in ONE place, the `useInput` below, for real keypresses on the process's own stdin.
import { Box, Static, Text, measureElement, useInput, usePaste, useStdout, useWindowSize, type DOMElement } from "ink";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { WAITING_TEXT } from "../chat-status.js";
import { ApprovalCard, type CardLayout } from "./approval-card.js";
import { cardRows, fitCard } from "./paging.js";
import type { ApprovalKey, ChatController } from "./controller.js";
import { applyKey, emptyEdit, oneLine, type LineEdit } from "./edit.js";
import { ItemView, ToolCardLine } from "./items.js";
import { seconds, statusFields, NARROW } from "./layout.js";
import type { Item } from "./state.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const CLEAR_SCREEN = "\x1b[2J\x1b[3J\x1b[H";

/** y, a, n (either case; an `a` must be pressed twice) answer a shell question; one character exactly, so a paste or an escape-coded sequence is never an answer */
export function approvalKeyOf(input: string, key: { escape?: boolean; ctrl?: boolean; meta?: boolean }): ApprovalKey | null {
  if (key.escape) return "esc";
  if (key.ctrl || key.meta || input.length !== 1) return null;

  // only a lowercase `a`, pressed twice, remembers a command: a capital A is no answer at all
  if (input === "A") return null;

  const letter = input.toLowerCase();

  return letter === "y" || letter === "a" || letter === "n" ? letter : null;
}

function Input({ edit, mode, columns }: { edit: LineEdit; mode: "ready" | "working" | "question"; columns: number }): ReactElement {
  const hints = columns >= NARROW ? "/help  /model  /new  /quit" : "";

  if (mode !== "ready") return <Text dimColor>{mode === "question" ? "› answer the question above" : "› working… Ctrl-C stops the turn"}</Text>;

  const before = edit.text.slice(0, edit.cursor);
  const at = edit.text.slice(edit.cursor, edit.cursor + 1);
  const after = edit.text.slice(edit.cursor + 1);

  return (
    <Box>
      <Box flexGrow={1} flexShrink={1}>
        <Text wrap="wrap">
          <Text bold color="cyan">
            ›{" "}
          </Text>
          {before}
          <Text inverse>{at === "" ? " " : at}</Text>
          {after}
        </Text>
      </Box>
      {hints === "" ? null : (
        <Box flexShrink={0} marginLeft={1}>
          <Text dimColor>{hints}</Text>
        </Box>
      )}
    </Box>
  );
}

export function App({ controller, extraLive }: { controller: ChatController; extraLive?: ReactNode }): ReactElement {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const { columns, rows } = useWindowSize();
  const { stdout } = useStdout();
  const [edit, setEdit] = useState<LineEdit>(emptyEdit());
  const [now, setNow] = useState(Date.now());
  const liveBox = useRef<DOMElement>(null);

  // the clock of the timers: only while a turn runs
  // (not while a question waits: a redraw of a card taller than the terminal clears the screen, and the command must stay where it is)
  const asking = state.approval !== null;

  useEffect(() => {
    if (!state.running || asking) return;

    const timer = setInterval(() => setNow(Date.now()), 120);

    return () => clearInterval(timer);
  }, [state.running, asking]);

  // the safety net: after every frame, while a question waits, the live part of the screen is measured; one that is not shorter than the window makes Ink clear
  // the whole screen on each redraw (the command's head scrolls away), so the keys stay off and only n answers
  useEffect(() => {
    if (state.approval !== null && liveBox.current !== null) controller.reportHeight(state.approval.id, measureElement(liveBox.current).height, rows - 1);
  });

  // /clear and Ctrl-L: start the screen again
  useEffect(() => {
    if (state.epoch > 0) stdout.write(CLEAR_SCREEN);
  }, [state.epoch]);

  usePaste((text) => {
    controller.noteKey();

    if (state.approval === null && !state.running) setEdit((e) => applyKey(e, oneLine(text), {}).edit);
  });

  useInput((input, key) => {
    // every key counts toward the quiet period of a shell question, also one typed while the turn ran or the screen did something else with it
    controller.noteKey();

    if (key.ctrl && input === "c") return void controller.interrupt();
    if (key.ctrl && input === "l") return controller.redraw();

    if (state.approval !== null) {
      // paging keys turn the pages of a long command
      if (input === " " || key.rightArrow || key.downArrow) return controller.turnPage(1);
      if (key.leftArrow || key.upArrow) return controller.turnPage(-1);

      const answer = approvalKeyOf(input, key);

      if (answer !== null) controller.pressApprovalKey(answer);
      else controller.cancelConfirm();

      return;
    }

    if (state.running) return;

    const done = applyKey(edit, input, key);

    setEdit(done.edit);

    if (done.submit !== null) controller.submit(done.submit);
  });

  const firstLive = state.items.findIndex((item) => item.kind === "tool" && item.status === "running");
  const settled: Item[] = firstLive < 0 ? state.items : state.items.slice(0, firstLive);
  const entries: Array<Item | { kind: "banner" }> = [{ kind: "banner" }, ...settled];
  const live: Item[] = firstLive < 0 ? [] : state.items.slice(firstLive);
  const fields = statusFields({ facts: state.facts, folder: controller.folder, modelName: controller.modelName, modelUrl: controller.modelUrl, tools: controller.tools, liveAll: controller.liveApproveAll }, columns);
  const waitingCard = state.approval === null ? -1 : live.findLastIndex((item) => item.kind === "tool" && item.shell && item.status === "running");
  // the card must fit the window: the status line and the input line, one row so the frame stays shorter than the window, the live rows above it and the card's own border, title, page header and keys line are
  // taken off; what is left is the body. (`reportHeight` below measures the real thing: the arithmetic cannot know what a live notice wraps to.)
  const inner = columns - 4;
  const body = state.approval === null ? [] : cardRows(state.approval.command.split("\n"), state.approval.folder, state.approval.flagged, inner);
  const fit = fitCard(body.length, rows - 3 - live.length);
  const layout: CardLayout = { fits: fit.fits && inner >= 12, pageRows: fit.pageRows, pages: fit.pages, rows: body, signature: `${columns}x${rows}:${live.length}` };
  const thinking = state.running && state.approval === null && live.length === 0;
  const spin = SPINNER[Math.floor(now / 120) % SPINNER.length] ?? "·";

  return (
    <>
      {/* Ink keeps ONE <Static>: the banner is its first entry */}
      <Static items={entries} key={`items-${state.epoch}`}>
        {(item, i) =>
          item.kind === "banner" ? (
            <Box key={i} flexDirection="column">
              <Text bold>{controller.banner()}</Text>
              <Text dimColor>{"─".repeat(Math.max(10, columns - 1))}</Text>
            </Box>
          ) : (
            <ItemView key={i} columns={columns} item={item} now={now} />
          )
        }
      </Static>
      <Box flexDirection="column" ref={liveBox} width={columns}>
        {live.map((item, i) => (item.kind === "tool" ? <ToolCardLine key={i} card={item} columns={columns} now={now} waiting={i === waitingCard} /> : <ItemView key={i} columns={columns} item={item} now={now} oneRow={state.approval !== null} />))}
        {extraLive}
        {thinking ? <Text dimColor>{`  ${spin} ${controller.waitingForModel() ? WAITING_TEXT : "thinking…"} (${seconds(Math.max(0, now - (state.turnStartedAt ?? now)))})`}</Text> : null}
        {state.approval === null ? null : <ApprovalCard approval={state.approval} columns={columns} layout={layout} onDrawn={(id, page) => controller.pageDrawn(id, page)} onLayout={(id, pages, fits, signature) => controller.layoutApproval(id, pages, fits, signature)} />}
        <Text dimColor wrap="truncate-end">{`${"─".repeat(2)} ${fields.join(" · ")} `}</Text>
        <Input columns={columns} edit={edit} mode={state.approval !== null ? "question" : state.running ? "working" : "ready"} />
      </Box>
    </>
  );
}
