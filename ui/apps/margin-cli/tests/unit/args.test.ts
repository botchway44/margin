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
