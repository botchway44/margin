// The core's rule (docs/plans/agent-core-cli.md section 2): nothing here may reach the UI toolchain, the app, or the browser.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "../src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);

    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

const FORBIDDEN_IMPORT = /^\s*(?:import|export)\b[^;]*?from\s+["'](svelte|\$app|#lib\/|@sveltejs|@ggml-org|@lucide|phosphor|(?:\.\.\/)+apps\/)/m;
const FORBIDDEN_GLOBAL = /import\.meta\.env|\blocalStorage\b|\bwindow\.|\bdocument\./;

/** The source without whole-line comments, so prose that says "window." is not read as code. */
function code(path: string): string {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
}

describe("agent-core boundary", () => {
  it.each(files(SRC))("%s imports nothing from the app or a UI library", (path) => {
    expect(FORBIDDEN_IMPORT.test(readFileSync(path, "utf8"))).toBe(false);
  });

  it.each(files(SRC))("%s uses no browser global", (path) => {
    expect(FORBIDDEN_GLOBAL.test(code(path))).toBe(false);
  });

  it("the check can fail", () => {
    expect(FORBIDDEN_IMPORT.test(`import { x } from "#lib/utils/index.ts";`)).toBe(true);
    expect(FORBIDDEN_GLOBAL.test("const a = window.innerWidth;")).toBe(true);
  });
});
