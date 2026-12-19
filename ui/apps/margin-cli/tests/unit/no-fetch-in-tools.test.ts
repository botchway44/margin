// The plan's done-test for W1 (the agent-core-cli-tools plan (not in this repo) 3b): the CLI's tool code makes no network call of its own. Every call goes through the shared
// code in @margin/agent-core, so a `fetch(` under src/tools/ is a copy of app logic coming back.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TOOLS = join(import.meta.dirname, "../../src/tools");

/** Every line of code (not a comment) that calls `fetch(`, as `path:line`. */
function fetchCalls(dir: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): string[] {
  return readdirSync(dir).flatMap((name) =>
    read(join(dir, name))
      .split("\n")
      .flatMap((line, i) => (!/^\s*(\/\/|\/\*|\*)/.test(line) && /\bfetch\s*\(/.test(line) ? [`${name}:${i + 1}`] : [])),
  );
}

describe("margin-cli's tools make no network call of their own", () => {
  it("nothing under src/tools/ calls fetch(", () => {
    expect(fetchCalls(TOOLS)).toEqual([]);
  });

  it("the check can fail: it finds a planted call on line 2 of every file, and ignores a comment", () => {
    const names = readdirSync(TOOLS);

    expect(fetchCalls(TOOLS, () => "const a = 1;\nconst r = await fetch(url);")).toEqual(names.map((n) => `${n}:2`));
    expect(fetchCalls(TOOLS, () => "// fetch(url) is the shared code's job")).toEqual([]);
  });
});
