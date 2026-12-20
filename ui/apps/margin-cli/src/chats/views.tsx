// Draws rows of text (panes.ts). A row is already exactly as wide as its pane, so nothing here wraps or measures.
import { Text } from "ink";
import type { ReactElement } from "react";
import type { Row, Tone } from "./panes.js";

interface Look {
  bold?: boolean;
  color?: string;
  dimColor?: boolean;
  inverse?: boolean;
}

const LOOK: Record<Tone, Look> = { bold: { bold: true }, dim: { dimColor: true }, err: { color: "red" }, head: { dimColor: true }, plain: {}, sel: { inverse: true }, tool: { dimColor: true }, you: { color: "cyan" } };

export function Rows({ rows }: { rows: Row[] }): ReactElement {
  return (
    <>
      {rows.map((row, i) => (
        <Text key={i} {...LOOK[row.tone]} wrap="truncate-end">
          {row.text}
        </Text>
      ))}
    </>
  );
}

/** rows side by side with a thin rule between them (the preview on the right) */
export function Pairs({ left, right }: { left: Row[]; right: Row[] }): ReactElement {
  return (
    <>
      {left.map((row, i) => (
        <Text key={i} wrap="truncate-end">
          <Text {...LOOK[row.tone]}>{row.text}</Text>
          <Text dimColor>│</Text>
          <Text {...LOOK[right[i]?.tone ?? "plain"]}>{right[i]?.text ?? ""}</Text>
        </Text>
      ))}
    </>
  );
}
