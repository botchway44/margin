// The question for a shell command. Every row of the body (the command one numbered row per real line, the folder, the flagged note) is cut to the width BEFORE
// it is drawn (`paging.ts`), so the card's height is exactly what was counted; a card taller than the terminal is shown in pages, and no key answers until every
// page was drawn and read, a quiet moment passed, and the card fits the window. The answer is taken by the keyboard handler in `app.tsx`, not here.
import { Box, Text } from "ink";
import { useEffect, type ReactElement } from "react";
import type { CardRow, RowTone } from "./paging.js";
import type { Approval } from "./state.js";

export interface CardLayout {
  rows: CardRow[];
  /** body rows per page */
  pageRows: number;
  pages: number;
  /** the window is too small to draw it at all */
  fits: boolean;
  /** changes with the window size and the other live rows, so a resize starts the card over */
  signature: string;
}

const TONE: Record<RowTone, string | undefined> = { command: undefined, flagged: "yellow", meta: "gray" };

function Footer({ approval, layout }: { approval: Approval; layout: CardLayout }): ReactElement {
  if (approval.blocked) {
    return (
      <Text color="red" wrap="truncate-end">
        terminal too small: make the window taller or wider, or press n
      </Text>
    );
  }

  if (approval.armed && approval.confirm) {
    return (
      <Text wrap="truncate-end">
        <Text bold>[a]</Text> again: this command, rest of this turn · <Text bold>[y]</Text> once instead
      </Text>
    );
  }

  if (approval.armed) {
    return (
      <Text wrap="truncate-end">
        <Text bold>[y]</Text> once  <Text bold>[a][a]</Text> this command, rest of this turn  <Text bold>[n]</Text> no
      </Text>
    );
  }

  return (
    <Text color="yellow" wrap="truncate-end">
      {approval.seen.length < layout.pages ? (layout.pages > 1 ? "[space] next page · [←] back · y and a unlock after the last page · [n] no" : "reading… y and a unlock in a moment · [n] no") : "y and a unlock in a moment · [n] no (Esc)"}
    </Text>
  );
}

export function ApprovalCard({ approval, layout, onLayout, onDrawn, columns }: { approval: Approval; layout: CardLayout; onLayout: (id: number, pages: number, fits: boolean, signature: string) => void; onDrawn: (id: number, page: number) => void; columns: number }): ReactElement {
  // tell the controller how the card is cut on this terminal, then that this page is on screen (it counts as seen once it stays)
  useEffect(() => onLayout(approval.id, layout.pages, layout.fits, layout.signature), [approval.id, layout.pages, layout.fits, layout.signature]);
  useEffect(() => onDrawn(approval.id, approval.page), [approval.id, approval.page, approval.pages, layout.signature]);

  const first = approval.page * layout.pageRows;
  const shown = layout.fits ? layout.rows.slice(first, first + layout.pageRows) : [];

  return (
    <Box borderColor="yellow" borderStyle="round" flexDirection="column" paddingX={1} width={columns}>
      <Text bold color="yellow" wrap="truncate-end">
        {approval.ofFolder === true ? "use this folder?" : "run this command?"}
      </Text>
      {shown.map((row, i) => (
        <Text key={first + i} color={TONE[row.tone]} wrap="truncate-end">
          {row.text}
        </Text>
      ))}
      {layout.pages > 1 && layout.fits ? <Text color="yellow" wrap="truncate-end">{`lines ${first + 1}-${first + shown.length} of ${layout.rows.length} (${layout.rows.length - shown.length} lines hidden) · page ${approval.page + 1}/${layout.pages}`}</Text> : null}
      <Footer approval={approval} layout={layout} />
    </Box>
  );
}
