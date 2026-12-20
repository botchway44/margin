// The question for a shell command. The FULL command is shown (never cut with an ellipsis): wrapped, with newlines written `\n` and other control characters
// `\xNN` (`safeCommand`, done before it reached the state). When it is taller than the terminal it is shown in pages, and no key answers until every page was
// shown and a quiet moment passed. The answer is taken by the keyboard handler in `app.tsx`, not by this component.
import { Box, Text } from "ink";
import { useEffect, type ReactElement } from "react";
import type { Approval } from "./state.js";

export interface CardLayout {
  /** the command cut into lines that fit the width */
  lines: string[];
  /** lines per page */
  rows: number;
  pages: number;
}

export function ApprovalCard({ approval, layout, onLayout, columns }: { approval: Approval; layout: CardLayout; onLayout: (id: number, pages: number) => void; columns: number }): ReactElement {
  // tell the controller how the card is cut on this terminal; it starts the quiet wait once the whole command has been shown
  useEffect(() => onLayout(approval.id, layout.pages), [approval.id, layout.pages]);

  const first = approval.page * layout.rows;
  const shown = layout.lines.slice(first, first + layout.rows);
  const hidden = layout.lines.length - shown.length;
  const seenAll = approval.furthest >= layout.pages - 1;

  return (
    <Box borderColor="yellow" borderStyle="round" flexDirection="column" paddingX={1} width={columns}>
      <Text bold color="yellow">
        run this command?
      </Text>
      {shown.map((line, i) => (
        <Text key={first + i}>{line}</Text>
      ))}
      {layout.pages > 1 ? <Text color="yellow">{`lines ${first + 1}-${first + shown.length} of ${layout.lines.length} (${hidden} lines hidden) · page ${approval.page + 1}/${layout.pages}`}</Text> : null}
      <Text dimColor wrap="wrap">{`folder: ${approval.folder}`}</Text>
      {approval.flagged === null ? null : <Text color="yellow" wrap="wrap">{`flagged: ${approval.flagged}`}</Text>}
      {approval.armed ? (
        <Text wrap="truncate-end">
          <Text bold>[y]</Text> once <Text bold>[a]</Text> this command, rest of this turn <Text bold>[n]</Text> no (Esc)
        </Text>
      ) : seenAll ? (
        <Text dimColor>keys unlock in a moment…</Text>
      ) : (
        <Text color="yellow" wrap="truncate-end">
          [space] next page · [←] back · y, a and n unlock after the last page
        </Text>
      )}
    </Box>
  );
}
