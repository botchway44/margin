// The chat screen. Layout: a banner and the finished items go to the terminal's own scrollback (Ink's <Static>, written once and never redrawn); below them
// the part that changes: the running tool cards, the thinking line, the shell question, the status line and the input.
// Keys are read in ONE place, the `useInput` below, for real keypresses on the process's own stdin.
import { Box, Static, Text, useInput, usePaste, useStdout, useWindowSize } from "ink";
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { ApprovalCard } from "./approval-card.js";
import type { ApprovalKey, ChatController } from "./controller.js";
import { applyKey, emptyEdit, oneLine, type LineEdit } from "./edit.js";
import { ItemView, ToolCardLine } from "./items.js";
import { seconds, statusFields, NARROW } from "./layout.js";
import type { Item } from "./state.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const CLEAR_SCREEN = "\x1b[2J\x1b[3J\x1b[H";

/** a, y, n (either case) answer a shell question; one character exactly, so a paste or an escape-coded sequence is never an answer */
export function approvalKeyOf(input: string, key: { escape?: boolean; ctrl?: boolean; meta?: boolean }): ApprovalKey | null {
  if (key.escape) return "esc";
  if (key.ctrl || key.meta || input.length !== 1) return null;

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

export function App({ controller }: { controller: ChatController }): ReactElement {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const { columns } = useWindowSize();
  const { stdout } = useStdout();
  const [edit, setEdit] = useState<LineEdit>(emptyEdit());
  const [now, setNow] = useState(Date.now());

  // the clock of the timers: only while a turn runs
  useEffect(() => {
    if (!state.running) return;

    const timer = setInterval(() => setNow(Date.now()), 120);

    return () => clearInterval(timer);
  }, [state.running]);

  // /clear and Ctrl-L: start the screen again
  useEffect(() => {
    if (state.epoch > 0) stdout.write(CLEAR_SCREEN);
  }, [state.epoch]);

  usePaste((text) => {
    if (!state.running && state.approval === null) setEdit((e) => applyKey(e, oneLine(text), {}).edit);
  });

  useInput((input, key) => {
    if (key.ctrl && input === "c") return void controller.interrupt();
    if (key.ctrl && input === "l") return controller.redraw();

    if (state.approval !== null) {
      const answer = approvalKeyOf(input, key);

      if (answer !== null) controller.pressApprovalKey(answer);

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
  const fields = statusFields({ facts: state.facts, folder: controller.folder, modelName: controller.modelName, modelUrl: controller.modelUrl, tools: controller.tools }, columns);
  const waitingCard = state.approval === null ? -1 : live.findLastIndex((item) => item.kind === "tool" && item.shell && item.status === "running");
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
      <Box flexDirection="column" width={columns}>
        {live.map((item, i) => (item.kind === "tool" ? <ToolCardLine key={i} card={item} columns={columns} now={now} waiting={i === waitingCard} /> : <ItemView key={i} columns={columns} item={item} now={now} />))}
        {thinking ? <Text dimColor>{`  ${spin} thinking… (${seconds(Math.max(0, now - (state.turnStartedAt ?? now)))})`}</Text> : null}
        {state.approval === null ? null : <ApprovalCard approval={state.approval} columns={columns} onShown={(id) => controller.arm(id)} />}
        <Text dimColor wrap="truncate-end">{`${"─".repeat(2)} ${fields.join(" · ")} `}</Text>
        <Input columns={columns} edit={edit} mode={state.approval !== null ? "question" : state.running ? "working" : "ready"} />
      </Box>
    </>
  );
}
