import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = resolve(import.meta.dirname, "..", "..", "src");

/** the modules a file loads at startup: static `import ... from` and `export ... from` only (a dynamic import() is loaded later, on demand) */
function staticImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const found: string[] = [];

  for (const match of text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)) found.push(match[1] ?? "");
  for (const match of text.matchAll(/^\s*import\s+"([^"]+)"/gm)) found.push(match[1] ?? "");

  return found;
}

function source(from: string, spec: string): string {
  const base = join(dirname(from), spec.replace(/\.js$/, ""));

  return existsSync(`${base}.ts`) ? `${base}.ts` : `${base}.tsx`;
}

function closure(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const todo = [entry];

  while (todo.length > 0) {
    const file = todo.pop() ?? "";

    if (files.has(file)) continue;
    files.add(file);

    for (const spec of staticImports(file)) {
      if (spec.startsWith(".")) todo.push(source(file, spec));
      else packages.add(spec);
    }
  }

  return { files, packages };
}

describe("ask, stack and every script never load the interactive screen", () => {
  it("bin.js reaches neither ink, react, nor anything under tui/ at startup", () => {
    const { files, packages } = closure(join(src, "bin.ts"));

    expect(files.size).toBeGreaterThan(20);
    expect([...packages].filter((p) => p === "ink" || p === "react" || p.startsWith("react/") || p.startsWith("ink-"))).toEqual([]);
    expect([...files].filter((f) => f.includes(`${join(src, "tui")}/`))).toEqual([]);
  });

  it("the only way in is one dynamic import in chat.ts, behind the terminal check", () => {
    const text = readFileSync(join(src, "chat.ts"), "utf8");
    const dynamic = [...text.matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]);

    expect(dynamic).toEqual(["./tui/run.js"]);
    expect(text.indexOf("wantsTui(")).toBeLessThan(text.indexOf('import("./tui/run.js")'));
  });

  it("the walker does see ink and react where they are loaded (positive control)", () => {
    const { packages } = closure(join(src, "tui", "run.tsx"));

    expect(packages.has("ink")).toBe(true);
    expect(packages.has("react")).toBe(true);
  });

  it("chats is loaded by one dynamic import in cli.ts; its plain path reaches neither ink, react nor the screen", () => {
    const dynamic = [...readFileSync(join(src, "cli.ts"), "utf8").matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]);
    const { files, packages } = closure(join(src, "chats", "command.ts"));

    expect(dynamic).toEqual(["./chats/command.js"]);
    expect([...packages].filter((p) => p === "ink" || p === "react" || p.startsWith("react/") || p.startsWith("ink-"))).toEqual([]);
    expect([...files].filter((f) => f.endsWith(".tsx"))).toEqual([]);
  });

  it("the picker screen and the continue step are the two dynamic imports in command.ts, behind the terminal check, and the screen does load ink and react (positive control)", () => {
    const text = readFileSync(join(src, "chats", "command.ts"), "utf8");
    const dynamic = [...text.matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]);
    const { packages } = closure(join(src, "chats", "run.tsx"));

    expect(dynamic).toEqual(["./run.js", "./continue.js"]);
    expect(text.indexOf("wantsTui(")).toBeLessThan(text.indexOf('import("./run.js")'));
    expect(packages.has("ink")).toBe(true);
    expect(packages.has("react")).toBe(true);
  });
});
