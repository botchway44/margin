// The picker screen. Keys are read in ONE place (`useInput` below) and turned into calls on the controller; nothing here asks the store for anything itself.
// Layout: a header line, the table (windowed: only the rows that fit around the cursor are drawn), the preview (right of the table from 110 columns, below it
// from 60, hidden under that where `p` shows it full-screen), and one hint line. The frame is one row shorter than the window so Ink never has to clear the screen.
import { Box, Text, useApp, useInput, usePaste, useWindowSize, type Key } from "ink";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { applyKey, emptyEdit, type KeyFlags, type LineEdit } from "../tui/edit.js";
import { NARROW } from "../tui/layout.js";
import { fit, headerLine, planColumns, rowLine } from "./columns.js";
import type { PickerController, PickerState } from "./controller.js";
import { blank, helpRows, previewRows, transcriptRows, type Row } from "./panes.js";
import { Pairs, Rows } from "./views.js";

/** the preview is beside the table from this many columns, and this wide */
const SIDE = 110;
const SIDE_WIDTH = 44;
const BELOW_ROWS = 10;
/** one movement key repeated: what a held key looks like when it arrives in one piece */
const REPEAT = /^([jkgG])\1*$/;

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

function headerText(state: PickerState, edit: LineEdit, columns: number, url: string): string {
  const count = `${state.rows.length}${state.hasMore ? "+" : ""} chats`;

  if (state.filtering || state.filter !== "") return `/ ${state.filtering ? `${edit.text.slice(0, edit.cursor)}▌${edit.text.slice(edit.cursor)}` : state.filter}  · ${count}`;

  return columns >= NARROW ? `margin chats · ${hostOf(url)} · ${count}` : `margin chats · ${count}`;
}

function message(state: PickerState): string | null {
  if (state.list === "loading" && state.rows.length === 0) return "loading chats…";
  if (state.list === "empty") return "no chats in this store";
  if (state.list === "nomatch") return `no chat matches "${state.filter}"`;
  if (state.list === "error") return `${state.error ?? "the store did not answer"}   (q to quit)`;

  return null;
}

/** the first row to draw so the cursor is inside the window, near its middle */
export function windowTop(count: number, cursor: number, size: number): number {
  return Math.max(0, Math.min(cursor - Math.floor(size / 2), count - size));
}

function listRowsFor(state: PickerState, plan: ReturnType<typeof planColumns>, size: number, now: number): Row[] {
  const head: Row = { text: headerLine(plan), tone: "head" };
  const words = message(state);

  if (words !== null) return [head, { text: fit(words, plan.total), tone: state.list === "error" ? "err" : "dim" }, ...Array.from({ length: Math.max(0, size - 1) }, () => blank(plan.total))];

  const top = windowTop(state.rows.length, state.cursor, size);
  const body: Row[] = state.rows.slice(top, top + size).map((row, i) => ({ text: rowLine(row, plan, top + i === state.cursor, now), tone: top + i === state.cursor ? "sel" : "plain" }));

  while (body.length < size) body.push(blank(plan.total));

  return [head, ...body];
}

export function ChatsApp({ controller }: { controller: PickerController }): ReactElement {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const { columns, rows } = useWindowSize();
  const { exit } = useApp();
  const [edit, setEditState] = useState<LineEdit>(emptyEdit());
  // the edit is also kept in a ref: pieces of one paste arrive as separate key events before a redraw, and each must start from what the one before left
  const editRef = useRef(edit);
  const setEdit = (next: LineEdit): void => {
    editRef.current = next;
    setEditState(next);
  };
  const [fromBottom, setFromBottom] = useState(0);
  const metrics = useRef({ at: 0, page: 10, scrollMax: 0 });
  // one row shorter than the window, so Ink never has to clear the screen; under 5 rows there is no room for a table
  const height = rows - 1;
  const tooSmall = height < 5;
  const open = state.transcript;
  const trows = useMemo(() => (open === null ? [] : transcriptRows(open.lines, columns)), [open?.lines, columns]);
  const view = Math.max(1, height - 2);

  metrics.current.scrollMax = Math.max(0, trows.length - view);

  useEffect(() => {
    if (state.quit) exit();
  }, [state.quit]);
  useEffect(() => {
    metrics.current.at = 0;
    setFromBottom(0);
  }, [open?.row]);
  // a short chat leaves the screen half empty: read the page above too
  useEffect(() => {
    if (open !== null && !open.loading && open.nextCursor !== null && trows.length <= view) controller.loadOlder();
  }, [open, trows.length, view]);

  const typeInto = (input: string, key: KeyFlags): void => {
    const before = editRef.current;
    const next = applyKey(before, input, key).edit;

    setEdit(next);

    if (next.text !== before.text) controller.setFilter(next.text);
  };

  const onKey = (input: string, key: Key): void => {
    if (key.ctrl && input === "c") return controller.quit();

    if (tooSmall) return input === "q" ? controller.quit() : undefined;

    if (state.help) return controller.toggleHelp();

    if (open !== null) {
      const scroll = (by: number): void => {
        // kept in the ref too: keys that arrive together must each start from the position the one before left
        const next = Math.min(metrics.current.scrollMax, Math.max(0, metrics.current.at + by));

        metrics.current.at = next;
        setFromBottom(next);

        if (next >= metrics.current.scrollMax) controller.loadOlder();
      };

      if (key.escape || input === "q") return controller.closeTranscript();
      if (key.upArrow || input === "k") return scroll(1);
      if (key.downArrow || input === "j") return scroll(-1);
      if (key.pageUp) return scroll(view - 1);
      if (key.pageDown) return scroll(-(view - 1));
      if (input === "g") return scroll(metrics.current.scrollMax);
      if (input === "G") return scroll(-metrics.current.scrollMax);

      return;
    }

    if (state.filtering) {
      if (key.return) return controller.endFilter();
      if (key.escape) {
        setEdit(emptyEdit());

        return controller.clearFilter();
      }

      if (key.upArrow) return controller.move(-1);
      if (key.downArrow) return controller.move(1);
      if (key.pageUp) return controller.move(-metrics.current.page);
      if (key.pageDown) return controller.move(metrics.current.page);

      return typeInto(input, key);
    }

    if (key.escape) {
      if (state.filter === "") return controller.quit();
      setEdit(emptyEdit());

      return controller.clearFilter();
    }

    if (input === "q") return controller.quit();
    if (key.upArrow || input === "k") return controller.move(-1);
    if (key.downArrow || input === "j") return controller.move(1);
    if (key.pageUp) return controller.move(-metrics.current.page);
    if (key.pageDown) return controller.move(metrics.current.page);
    if (input === "g") return controller.top();
    if (input === "G") return controller.bottom();
    if (input === "p") return controller.togglePreview();
    if (input === "h" || input === "?") return controller.toggleHelp();

    if (input === "/") {
      setEdit({ ...emptyEdit(), cursor: state.filter.length, text: state.filter });

      return controller.beginFilter();
    }

    if (input === "o") return controller.openTranscript();
    if (key.return) controller.choose();
  };

  // pasted text (bracketed paste, which `usePaste` turns on) never reaches `useInput`: it types into the filter while that is open and is ignored otherwise
  usePaste((text) => {
    if (!state.filtering || open !== null || state.help || tooSmall) return;

    typeInto(text.replace(/[\r\n]+/g, ""), {});
  });

  useInput((input, key) => {
    const chars = [...input];

    if (key.ctrl || key.meta || key.escape || key.return || chars.length <= 1) return onKey(input, key);

    // a terminal can hand a held key over as one chunk ("jjjj"): that is key repeat. Any other chunk of several characters is a paste that was not marked as one.
    if (REPEAT.test(input) && !state.filtering) for (const char of chars) onKey(char, key);
    else if (state.filtering) onKey(input.replace(/[\r\n]+/g, ""), key);
  });

  if (tooSmall) return <Text>terminal too small, q quits</Text>;

  if (state.help) return <Frame hint="" rows={helpRows(columns).slice(0, height)} title="" />;

  if (open !== null) {
    const end = trows.length - Math.min(fromBottom, metrics.current.scrollMax);
    const slice = trows.slice(Math.max(0, end - view), end);

    while (slice.length < view) slice.push(blank(columns));

    const status = open.error ?? (open.loading ? "loading…" : open.nextCursor === null ? "start of the chat" : "");

    return <Frame hint={columns >= NARROW ? "↑↓ scroll · PgUp PgDn · g G ends · Esc back · q back" : "↑↓ scroll · Esc back"} rows={slice} title={`${open.row.name}${open.row.priv ? " [priv]" : ""}${status === "" ? "" : `  · ${status}`}`} />;
  }

  const selected = controller.selected();
  const now = Date.now();

  if (columns < NARROW && state.previewOn) {
    metrics.current.page = view - 1;

    return <Frame hint="p list · ↑↓ chat · q quit" rows={previewRows(selected, state.preview, columns, view)} title={headerText(state, edit, columns, controller.options.url)} />;
  }

  const side = columns >= SIDE && state.previewOn;
  const below = !side && state.previewOn && height - 3 - BELOW_ROWS >= 5;
  const listWidth = side ? columns - SIDE_WIDTH - 1 : columns;
  const size = height - 3 - (below ? BELOW_ROWS + 1 : 0);
  const plan = planColumns(listWidth);
  const table = listRowsFor(state, plan, size, now);
  const hint = state.refused !== null ? state.refused : state.moreError !== null ? `could not load more: ${state.moreError} (trying again in a few seconds)` : state.filtering ? "type to filter · ↑↓ move · Enter keep · Esc clear" : columns >= NARROW ? "↑↓ move · / filter · Enter continue · o read · p preview · h help · q quit" : "/ filter · Enter continue · o read · q quit";

  metrics.current.page = Math.max(1, size - 1);

  return (
    <Box flexDirection="column" width={columns}>
      <Text bold wrap="truncate-end">
        {headerText(state, edit, columns, controller.options.url)}
      </Text>
      {side ? <Pairs left={table} right={previewRows(selected, state.preview, SIDE_WIDTH, size + 1)} /> : <Rows rows={table} />}
      {below ? <Text dimColor>{"─".repeat(columns)}</Text> : null}
      {below ? <Rows rows={previewRows(selected, state.preview, columns, BELOW_ROWS)} /> : null}
      <Text dimColor wrap="truncate-end">
        {hint}
      </Text>
    </Box>
  );
}

function Frame({ title, rows, hint }: { title: string; rows: Row[]; hint: string }): ReactElement {
  return (
    <Box flexDirection="column">
      {title === "" ? null : (
        <Text bold wrap="truncate-end">
          {title}
        </Text>
      )}
      <Rows rows={rows} />
      {hint === "" ? null : (
        <Text dimColor wrap="truncate-end">
          {hint}
        </Text>
      )}
    </Box>
  );
}
