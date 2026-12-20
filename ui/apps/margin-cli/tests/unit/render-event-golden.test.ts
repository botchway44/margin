import { describe, expect, it } from "vitest";
import { renderEvent } from "../../src/chat.js";

const j = (value: object): string => JSON.stringify(value);

// Recorded from the implementation before it was split into a shared parser and a plain formatter: the plain chat prints these bytes.
describe("renderEvent golden (the plain chat output must not change)", () => {
  const cases: Array<[string, string, string | null]> = [
    ["answer trims", j({ event: "answer", text: "  hi there \n" }), "\nhi there\n"],
    ["answer without text", j({ event: "answer" }), "\n\n"],
    ["answer keeps inner newlines", j({ event: "answer", text: "a\n\nb" }), "\na\n\nb\n"],
    ["shell tool call", j({ event: "tool_call", name: "exec_shell_command", arguments: j({ command: "npm   test\n--x" }) }), "  · $ npm test --x"],
    ["shell tool call with no command", j({ event: "tool_call", name: "exec_shell_command", arguments: "{}" }), "  · $ "],
    ["file tool path", j({ event: "tool_call", name: "read_file", arguments: j({ path: "/a/b.ts" }) }), "  · read_file /a/b.ts"],
    ["query tool", j({ event: "tool_call", name: "search_chats", arguments: j({ query: "red  fox" }) }), "  · search_chats red fox"],
    ["pattern tool", j({ event: "tool_call", name: "grep", arguments: j({ pattern: "foo" }) }), "  · grep foo"],
    ["path wins over query", j({ event: "tool_call", name: "x", arguments: j({ path: "p", query: "q" }) }), "  · x p"],
    ["bad arguments json", j({ event: "tool_call", name: "read_file", arguments: "{not json" }), "  · read_file "],
    ["no name", j({ event: "tool_call", arguments: "{}" }), "  · tool "],
    ["long detail cut at 160", j({ event: "tool_call", name: "read_file", arguments: j({ path: "x".repeat(200) }) }), `  · read_file ${"x".repeat(160)}`],
    ["shell exit", j({ event: "shell", exitCode: 2 }), "    exit 2"],
    ["shell exit undefined", j({ event: "shell" }), "    exit undefined"],
    ["shell null exit", j({ event: "shell", exitCode: null, refusal: null }), "    exit null"],
    ["shell refusal", j({ event: "shell", refusal: "declined" }), "    refused: declined"],
    ["warnings", j({ event: "run_start", warnings: ["one", "two"] }), "  ! one\n  ! two"],
    ["no warnings", j({ event: "run_start", warnings: [] }), null],
    ["run_start without warnings", j({ event: "run_start" }), null],
    ["error message", j({ event: "error", message: "boom" }), "  error: boom"],
    ["error without message", j({ event: "error", code: 1 }), '  error: {"event":"error","code":1}'],
    ["unknown event", j({ event: "request" }), null],
    ["event without kind", j({ a: 1 }), null],
    ["plain text", "just text", "just text"],
    ["plain text keeps spaces", "  indented", "  indented"],
    ["blank", "   ", null],
    ["json number", "123", null],
    ["json string", '"abc"', null],
  ];

  it.each(cases)("%s", (_name, line, expected) => {
    expect(renderEvent(line)).toBe(expected);
  });
});
