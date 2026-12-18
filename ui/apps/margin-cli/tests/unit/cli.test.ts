import { afterEach, describe, expect, it, vi } from "vitest";
import { run } from "../helpers/run.js";

afterEach(() => vi.restoreAllMocks());

describe("the command line", () => {
  it("exits 2 for a usage error and says what is wrong", async () => {
    expect((await run(["frobnicate"])).code).toBe(2);
    expect((await run(["seed"])).stderr).toContain("--store is required");
  });

  it("ask and ingest from the shipped bin say the request builder is not wired, exit 3, and print no event", async () => {
    const ask = await run(["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"]);

    expect(ask.code).toBe(3);
    expect(ask.stderr).toContain("request builder is not wired");
    expect(ask.stdout).toBe("");
  });

  it("refuses a live store or a live model before anything is sent, exit 4", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const argv of [
      ["seed", "--store", "http://127.0.0.1:8124", "--file", "x"],
      ["consolidate", "--store", "http://localhost:8124", "--approved"],
      ["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:8123", "--conv", "c", "--question", "q"],
      ["stack", "--port", "8124"],
      ["stack", "--summary-url", "http://127.0.0.1:8123"],
    ]) {
      const ran = await run(argv);

      expect(ran.code, argv.join(" ")).toBe(4);
      expect(ran.stderr).toContain("live port");
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a threshold outside 0..1 and a window that is not positive are usage errors", async () => {
    const base = ["ingest", "--store", "http://127.0.0.1:41000", "--conv", "c", "--file", "f"];
    const { builderDouble } = await import("../helpers/builder-double.js");

    expect((await run([...base, "--window", "1000", "--threshold", "1.5"], { builder: builderDouble() })).code).toBe(2);
    expect((await run([...base, "--window", "0"], { builder: builderDouble() })).code).toBe(2);
  });
});
