// C-467 S2b, the property that matters most: only `chat`, in this process, can open the live store. `ask`, `stack`, `seed`, `ingest` and `consolidate` (the benchmark
// and test paths) never reach it, from argv or by any other way. A fetch recorder stands in for the network: no request ever leaves for a live port.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { issueLiveStoreGrant, LiveRefusal, LiveStoreGrant } from "../../src/guard.js";
import { StoreClient } from "../../src/store-client.js";
import { run } from "../helpers/run.js";
import { installLiveFetch, LIVE, type LiveFake } from "../helpers/live-fetch.js";
import { TOKEN } from "../helpers/live-chat.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

let live: LiveFake | undefined;

afterEach(async () => {
  live?.restore();
  await live?.fake.store.close();
  live = undefined;
});

async function recorder(): Promise<LiveFake> {
  live = await installLiveFetch(mkdtempSync(join(tmpdir(), "grant-chat-")));

  return live;
}

describe("argv can never open the live store", () => {
  const argvs: Record<string, string[]> = {
    ask: ["ask", "--store", LIVE, "--model", "http://127.0.0.1:1", "--conv", "c", "--question", "q"],
    consolidate: ["consolidate", "--store", LIVE],
    ingest: ["ingest", "--store", LIVE, "--conv", "c", "--file", "none.json", "--window", "8000"],
    seed: ["seed", "--store", LIVE, "--file", "none.json"],
    stack: ["stack", "--port", "8124"],
  };

  for (const [name, argv] of Object.entries(argvs)) {
    it(`${name} against :8124 exits 4 and sends nothing`, async () => {
      const fake = await recorder();
      const ran = await run(argv);

      expect(ran.code).toBe(4);
      expect(ran.stderr).toMatch(/live port/);
      expect(fake.attempts).toEqual([]);
    });
  }

  it("not even with the live store named by its other spellings", async () => {
    const fake = await recorder();

    for (const url of ["http://localhost:8124", "http://127.0.0.1:8124/", "http://[::1]:8124"]) {
      expect((await run(["ask", "--store", url, "--model", "http://127.0.0.1:1", "--conv", "c", "--question", "q"])).code).toBe(4);
    }

    expect(fake.attempts).toEqual([]);
  });
});

describe("the grant", () => {
  it("cannot be made by calling the class: its constructor wants a key only guard.ts holds", () => {
    expect(() => new LiveStoreGrant(Symbol("guess"), LIVE, TOKEN)).toThrow(LiveRefusal);
  });

  it("is made only for a loopback address and a non-empty token", () => {
    expect(() => issueLiveStoreGrant("http://example.com:8124", TOKEN)).toThrow(LiveRefusal);
    expect(() => issueLiveStoreGrant(LIVE, "")).toThrow(LiveRefusal);
    expect(issueLiveStoreGrant(LIVE, TOKEN).url).toBe(LIVE);
  });

  it("never shows its token when printed or turned into JSON", () => {
    const grant = issueLiveStoreGrant(LIVE, "SECRET-TOKEN-VALUE");

    expect(JSON.stringify(grant)).not.toContain("SECRET-TOKEN-VALUE");
    expect(String(JSON.stringify({ grant }))).not.toContain("SECRET-TOKEN-VALUE");
  });

  it("opens the store for its own URL only", () => {
    const grant = issueLiveStoreGrant(LIVE, TOKEN);

    expect(() => new StoreClient(LIVE, grant)).not.toThrow();
    expect(new StoreClient(LIVE, grant).isLive).toBe(true);
    // another live port, and the same port spelled another way, stay refused
    for (const other of ["http://127.0.0.1:6026", "http://127.0.0.1:8123", "http://127.0.0.1:8888", "http://localhost:8124", "http://[::1]:8124"]) expect(() => new StoreClient(other, grant)).toThrow(LiveRefusal);
  });

  it("without a grant the store is refused as ever, and a grant for another store changes nothing for a spare port", () => {
    expect(() => new StoreClient(LIVE)).toThrow(LiveRefusal);
    expect(() => new StoreClient(LIVE, undefined)).toThrow(LiveRefusal);

    const other = new StoreClient("http://127.0.0.1:41000", issueLiveStoreGrant(LIVE, TOKEN));

    expect(other.isLive).toBe(false);
  });

  it("runCli given a grant for :8124 still refuses `--store` pointing at another live port, and every benchmark command", async () => {
    const fake = await recorder();
    const grant = issueLiveStoreGrant(LIVE, TOKEN);
    const model = ["--model", "http://127.0.0.1:1"];

    expect((await run(["ask", "--store", "http://127.0.0.1:6026", ...model, "--conv", "c", "--question", "q"], { liveStoreGrant: grant })).code).toBe(4);
    expect((await run(["ask", "--store", "http://localhost:8124", ...model, "--conv", "c", "--question", "q"], { liveStoreGrant: grant })).code).toBe(4);
    expect((await run(["seed", "--store", LIVE, "--file", "none.json"], { liveStoreGrant: grant })).code).toBe(4);
    expect((await run(["ingest", "--store", LIVE, "--conv", "c", "--file", "none.json", "--window", "8000"], { liveStoreGrant: grant })).code).toBe(4);
    expect((await run(["consolidate", "--store", LIVE], { liveStoreGrant: grant })).code).toBe(4);
    expect(fake.attempts).toEqual([]);
  });
});

describe("no code path makes a grant from argv or the environment", () => {
  const src = join(import.meta.dirname, "..", "..", "src");
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".ts") || entry.name.endsWith(".tsx") ? [join(dir, entry.name)] : []));
  const mentions = (needle: string): string[] => files(src).filter((file) => readFileSync(file, "utf8").includes(needle)).map((file) => file.slice(src.length + 1));

  it("only guard.ts defines it and only the chat command issues it", () => {
    expect(mentions("issueLiveStoreGrant(").sort()).toEqual(["chat-command.ts", "guard.ts"]);
    expect(mentions("new LiveStoreGrant(")).toEqual(["guard.ts"]);
  });

  it("no flag or variable is named for a grant", () => {
    for (const file of files(src)) expect(readFileSync(file, "utf8"), file).not.toMatch(/live[-_]store[-_]grant|["'`]--?(grant|live)["'`]|MARGIN_LIVE/i);
  });
});
