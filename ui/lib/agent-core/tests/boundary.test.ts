// The core's rule (the agent-core-cli plan (not in this repo) section 2): nothing here may reach the UI toolchain, the app, or the browser.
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

/** The source without whole-line comments, so prose that says "window." is not read as code. */
function code(path: string): string {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
}

/** Every module the text loads: `from "x"`, a side-effect `import "x"`, a dynamic `import("x")` and `require("x")`. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

function specifiers(text: string): string[] {
  return [...text.matchAll(SPECIFIER)].map((m) => m[1]);
}

/** Allowed: a file of the core (./x, ../x inside src) or a node: built-in. Anything else (a package, #lib/, the app) is a violation. */
function violations(text: string): string[] {
  return specifiers(text).filter((s) => !(s.startsWith("node:") || (/^\.\.?\//.test(s) && !/(^|\/)apps\//.test(s))));
}

const FORBIDDEN_GLOBAL = /import\.meta\.env|\blocalStorage\b|\bwindow\.|\bdocument\./;

describe("agent-core boundary", () => {
  it.each(files(SRC))("%s imports nothing from the app, a package or a UI library", (path) => {
    expect(violations(code(path))).toEqual([]);
  });

  it.each(files(SRC))("%s uses no browser global", (path) => {
    expect(FORBIDDEN_GLOBAL.test(code(path))).toBe(false);
  });

  it("the check can fail, for every way of loading a module", () => {
    expect(violations(`import { x } from "#lib/utils/index.ts";`)).toEqual(["#lib/utils/index.ts"]);
    expect(violations(`import "svelte";`)).toEqual(["svelte"]);
    expect(violations(`const m = await import("@lucide/svelte");`)).toEqual(["@lucide/svelte"]);
    expect(violations(`const m = require("phosphor-svelte");`)).toEqual(["phosphor-svelte"]);
    expect(violations(`export * from "../../../apps/chat/src/lib/enums/index.ts";`).length).toBe(1);
    expect(violations(`import { a } from "./a.js"; import fs from "node:fs";`)).toEqual([]);
    expect(FORBIDDEN_GLOBAL.test("const a = window.innerWidth;")).toBe(true);
  });
});
