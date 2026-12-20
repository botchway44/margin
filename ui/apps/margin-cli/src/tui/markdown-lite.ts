// Markdown-lite for an answer: fenced code blocks, `code` spans and **bold**. Nothing else is interpreted (no HTML, no links, no images), and the input is
// already cleaned text. Pure: the screen turns the result into Ink components.

export type Span = { kind: "text" | "bold" | "code"; text: string };
export type Block = { kind: "paragraph"; spans: Span[] } | { kind: "code"; lines: string[] } | { kind: "blank" };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/;

export function inlineSpans(line: string): Span[] {
  const spans: Span[] = [];

  for (const part of line.split(INLINE)) {
    if (part === "") continue;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) spans.push({ kind: "bold", text: part.slice(2, -2) });
    else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) spans.push({ kind: "code", text: part.slice(1, -1) });
    else spans.push({ kind: "text", text: part });
  }

  return spans;
}

export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  let code: string[] | null = null;

  for (const line of text.replace(/\t/g, "    ").split("\n")) {
    if (line.trimStart().startsWith("```")) {
      if (code === null) code = [];
      else {
        blocks.push({ kind: "code", lines: code });
        code = null;
      }

      continue;
    }

    if (code !== null) code.push(line);
    else blocks.push(line.trim() === "" ? { kind: "blank" } : { kind: "paragraph", spans: inlineSpans(line) });
  }

  // an unclosed fence still shows what was written
  if (code !== null) blocks.push({ kind: "code", lines: code });

  return blocks;
}
