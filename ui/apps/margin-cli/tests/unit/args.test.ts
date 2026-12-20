import { describe, expect, it } from "vitest";
import { parseArgs, UsageError, type FlagSpec } from "../../src/args.js";

const specs: Record<string, FlagSpec> = { go: { a: "string", flag: "boolean", n: "number", tag: "list" } };

describe("parseArgs", () => {
  it("reads strings, numbers, booleans and repeated lists, with a space or =", () => {
    const { command, flags } = parseArgs(["go", "--a", "x", "--n=0.7", "--flag", "--tag", "p", "--tag", "q"], specs);

    expect(command).toBe("go");
    expect(flags.string("a")).toBe("x");
    expect(flags.number("n")).toBe(0.7);
    expect(flags.boolean("flag")).toBe(true);
    expect(flags.list("tag")).toEqual(["p", "q"]);
    expect(flags.boolean("missing")).toBe(false);
  });

  it("refuses an unknown command, an unknown flag, a missing value and a text where a number belongs", () => {
    expect(() => parseArgs(["nope"], specs)).toThrow(UsageError);
    expect(() => parseArgs(["go", "--zzz", "1"], specs)).toThrow(/unknown flag --zzz/);
    expect(() => parseArgs(["go", "--a"], specs)).toThrow(/needs a value/);
    expect(() => parseArgs(["go", "--n", "abc"], specs)).toThrow(/needs a number/);
    expect(() => parseArgs([], specs)).toThrow(/usage/);
  });

  it("require() says which flag is missing", () => {
    expect(() => parseArgs(["go"], specs).flags.require("a")).toThrow("--a is required");
  });
});

describe("an optional value (--own-store [DIR])", () => {
  const optional: Record<string, FlagSpec> = { go: { own: "optional", flag: "boolean", a: "string" } };

  it("with no value after it, or another flag after it, the flag is on and has no folder", () => {
    for (const argv of [["go", "--own"], ["go", "--own", "--flag"], ["go", "--own=", "--flag"]]) {
      const { flags } = parseArgs(argv, optional);

      expect(flags.has("own")).toBe(true);
      expect(flags.string("own")).toBeUndefined();
    }
  });

  it("with a value (a space or =), the flag is on and names the folder", () => {
    expect(parseArgs(["go", "--own", "/tmp/x"], optional).flags.string("own")).toBe("/tmp/x");
    expect(parseArgs(["go", "--own=/tmp/y", "--flag"], optional).flags.string("own")).toBe("/tmp/y");
  });

  it("is off when it is not given", () => {
    expect(parseArgs(["go", "--flag"], optional).flags.has("own")).toBe(false);
  });
});
