// A SIGTERM or SIGHUP (a closed terminal window) sent to the node pid ONLY, in the middle of a chat with a kept stack, must end with the store stopped and the data
// folder released. The REAL bin and the REAL store (uv, the checkout's own store): throwaway data folders, no model, no live port. The Ink chat runs on a
// pseudo-terminal (helpers/pty-run.py puts it in a process group of its own, as a shell does, so its death does not hang the terminal up for the store), the plain
// chat on pipes. Needs `npm run build` (dist/bin.js), `uv` and `python3`.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const BIN = join(import.meta.dirname, "../../dist/bin.js");
const PTY = join(import.meta.dirname, "../helpers/pty-run.py");
const has = (command: string): boolean => spawnSync(command, ["--version"], { stdio: "ignore" }).status === 0;
const ready = existsSync(BIN) && has("uv") && has("python3");
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

let work: string;
const started: number[] = [];

/** Every process below `pid`, from the process table. */
function descendants(pid: number): number[] {
  const table = new Map<number, number>();

  for (const line of execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);

    if (child !== undefined && parent !== undefined && !Number.isNaN(child)) table.set(child, parent);
  }

  const found: number[] = [];
  const queue = [pid];

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const [child, parent] of table) {
      if (parent === next && !found.includes(child)) {
        found.push(child);
        queue.push(child);
      }
    }
  }

  return found;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);

    return !/^Z/.test(execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim());
  } catch {
    return false;
  }
};

/** The processes that hold a file open under `folder` (the store's log and database). */
const holders = (folder: string): string => spawnSync("lsof", ["-t", "+D", folder], { encoding: "utf8" }).stdout.trim();

async function until(what: string, test: () => boolean, ms: number): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (test()) return;

    await sleep(200);
  }

  throw new Error(`timed out: ${what}`);
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-signal-"));
});

afterAll(() => {
  for (const pid of started) if (alive(pid)) process.kill(pid, "SIGKILL"); // only what this file started, by pid

  rmSync(work, { force: true, recursive: true });
});

async function run(kind: "plain" | "tui", signal: "SIGTERM" | "SIGHUP"): Promise<{ stores: number[]; holdersAfter: string; nodeAlive: boolean }> {
  const data = join(work, `${kind}-${signal}`);
  const args = [process.execPath, BIN, "chat", "--data-dir", data];
  const env = { ...process.env, TERM: kind === "tui" ? "xterm-256color" : "dumb" };
  const holder: ChildProcess = spawn("python3", ["-I", PTY, ...args], { env, stdio: ["ignore", "pipe", "ignore"] });

  started.push(holder.pid ?? 0);

  const node = Number(await new Promise<string>((done) => holder.stdout?.once("data", (chunk) => done(String(chunk).trim()))));

  started.push(node);

  // the chat is up once the store it started holds the data folder (the store is the node's child, `uv`, and the python it runs)
  await until("the store holds the data folder", () => existsSync(join(data, "logs", "store.log")) && descendants(node).length >= 2 && holders(data) !== "", 90_000);
  await sleep(1500);

  const stores = descendants(node);

  started.push(...stores);
  expect(stores.length, "positive control: the chat did start a store").toBeGreaterThan(0);
  process.kill(node, signal); // the node pid ONLY

  await until("the chat has ended", () => !alive(node), 30_000);
  await until("the store has gone", () => stores.every((pid) => !alive(pid)), 20_000).catch(() => undefined);

  return { holdersAfter: holders(data), nodeAlive: alive(node), stores: stores.filter(alive) };
}

describe.skipIf(!ready)("a signal sent to the chat's node pid only", () => {
  for (const kind of ["plain", "tui"] as const) {
    for (const signal of ["SIGTERM", "SIGHUP"] as const) {
      it(`${signal} in the ${kind} chat stops the store and releases the data folder`, async () => {
        const result = await run(kind, signal);

        expect(result.nodeAlive).toBe(false);
        expect(result.stores, "store processes left running").toEqual([]);
        expect(result.holdersAfter, "processes still holding the data folder").toBe("");
        expect(existsSync(join(work, `${kind}-${signal}`, "logs", "store.log"))).toBe(true); // a kept folder: it is still there, only released
        expect(readFileSync(join(work, `${kind}-${signal}`, "logs", "store.log"), "utf8").length).toBeGreaterThan(0);
      }, 180_000);
    }
  }
});
