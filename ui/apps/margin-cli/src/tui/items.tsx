// One transcript item as Ink components. Every string here arrived through `cleanView` / `cleanText`; nothing in this file parses an event or reads a key.
import { Box, Text } from "ink";
import type { ReactElement } from "react";
import { cardDuration, cardLabel } from "./layout.js";
import { parseMarkdown, type Span } from "./markdown-lite.js";
import type { Item, ToolCard } from "./state.js";

function Spans({ spans }: { spans: Span[] }): ReactElement {
  return (
    <Text>
      {spans.map((span, i) => (
        <Text key={i} bold={span.kind === "bold"} color={span.kind === "code" ? "cyan" : undefined}>
          {span.text}
        </Text>
      ))}
    </Text>
  );
}

/** an answer: paragraphs wrap to the width, fenced code keeps its lines behind a gutter */
export function Answer({ text }: { text: string }): ReactElement {
  return (
    <Box flexDirection="column" paddingLeft={2} marginTop={1}>
      {parseMarkdown(text).map((block, i) => {
        if (block.kind === "blank") return <Text key={i}> </Text>;
        if (block.kind === "paragraph") return <Spans key={i} spans={block.spans} />;

        return (
          <Box key={i} flexDirection="column">
            {block.lines.map((line, k) => (
              <Text key={k} color="cyan" wrap="wrap">
                {`│ ${line}`}
              </Text>
            ))}
          </Box>
        );
      })}
    </Box>
  );
}

const STATUS_COLOR: Record<ToolCard["status"], string> = { failed: "red", ok: "green", refused: "yellow", running: "gray" };

/** ONE line per call: it is cut at the right edge, never wrapped onto a second line */
export function ToolCardLine({ card, now, columns, waiting }: { card: ToolCard; now: number; columns: number; waiting: boolean }): ReactElement {
  const right = waiting ? "⚠ waiting for you" : cardDuration(card, now, columns);

  return (
    <Box paddingLeft={2} width={columns}>
      <Box flexGrow={1} flexShrink={1}>
        <Text color={waiting ? "yellow" : STATUS_COLOR[card.status]} wrap="truncate-end">
          {cardLabel(card)}
        </Text>
      </Box>
      {right === "" ? null : (
        <Box flexShrink={0} marginLeft={1}>
          <Text dimColor>{right}</Text>
        </Box>
      )}
    </Box>
  );
}

/** `oneRow`: while a shell question waits, a live item above it is one cut row (a long one would push the card off the screen) */
export function ItemView({ item, now, columns, oneRow = false }: { item: Item; now: number; columns: number; oneRow?: boolean }): ReactElement {
  if (oneRow && (item.kind === "answer" || item.kind === "notice" || item.kind === "you")) {
    return (
      <Box paddingLeft={2} width={columns}>
        <Text dimColor wrap="truncate-end">{item.text.replace(/\s+/g, " ")}</Text>
      </Box>
    );
  }

  switch (item.kind) {
    case "you":
      return (
        <Box marginTop={1}>
          <Text bold color="cyan">
            you{"  "}
          </Text>
          <Text wrap="wrap">{item.text}</Text>
        </Box>
      );
    case "answer":
      return <Answer text={item.text} />;
    case "notice":
      return (
        <Box paddingLeft={2}>
          <Text color={item.level === "error" ? "red" : item.level === "warn" ? "yellow" : undefined} dimColor={item.level === "info"} wrap="wrap">
            {item.text}
          </Text>
        </Box>
      );
    case "tool":
      return <ToolCardLine card={item} columns={columns} now={now} waiting={false} />;
  }
}

