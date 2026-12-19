// A command in the fence can read another process's environment (`ps eww`, KERN_PROCARGS2). The shipped bin, started with a fake token in ITS environment, must
// not hold it: it restarts itself (execve, same pid) with an allowlisted one. A FAKE store and a slow scripted model: nothing is executed. Needs `npm run build`.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JsonObject } from "../../src/json.js";
import { askStore, type AskStore } from "../helpers/ask-store.js";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

const BIN = join(import.meta.dirname, "../../dist/bin.js");
const TOKEN = "FAKE-TOKEN-clean-env-probe";
const names = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
const definition = (name: string): JsonObject => ({ function: { description: name, name, parameters: { properties: {}, type: "object" } }, type: "function" });

let work: string;
let model: ScriptedModel;
let fake: AskStore;

/** What another process of this user can read of `pid`'s environment: `ps eww` (the same kernel call a command in the fence would make). */
const environmentOf = (pid: number): string => execFileSync("ps", ["eww", "-p", String(pid)], { encoding: "utf8" });

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-clean-env-"));
  mkdirSync(join(work, "proj"));
  model = await startScriptedModel([], { chatDelayMs: 60_000, definitions: names.map(definition) });
  fake = await askStore(join(work, "chat"));
});

afterAll(async () => {
  await fake?.store.close();
  await model?.close();
  rmSync(work, { force: true, recursive: true });
});

describe("the bin's own environment", () => {
  it("the probe can report a positive: an ordinary process started with the token shows it to `ps eww`", async () => {
    const plain = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { env: { ...process.env, GITHUB_TOKEN: TOKEN }, stdio: "ignore" });

    try {
      await new Promise<void>((done) => setTimeout(done, 300));
      expect(environmentOf(plain.pid ?? 0)).toContain(TOKEN);
    } finally {
      plain.kill("SIGKILL");
    }
  });

  it.skipIf(!existsSync(BIN))("`ask --tools shell` started with the token in its environment does not expose it (and keeps its pid and its allowlisted names)", async () => {
    const child = spawn(process.execPath, [BIN, "ask", "--tools", "shell", "--folder", join(work, "proj"), "--shell-approval", "auto", "--store", fake.store.url, "--model", model.url, "--conv", "env1", "--question", "go", "--window", "8000"], { env: { ...process.env, GITHUB_TOKEN: TOKEN, MARGIN_SECRET_THING: TOKEN }, stdio: "ignore" });
    const pid = child.pid ?? 0;
    const exited = new Promise<void>((done) => child.once("exit", () => done()));

    try {
      for (let i = 0; i < 100 && !(fake.opened() !== null && model.chats.length > 0); i++) await new Promise<void>((done) => setTimeout(done, 100));

      expect(fake.opened()).not.toBeNull(); // in the middle of the run
      expect(child.exitCode).toBeNull(); // still the same process: it replaced itself, it did not hand over to a child

      const seen = environmentOf(pid);

      expect(seen).not.toContain(TOKEN);
      expect(seen).not.toContain("GITHUB_TOKEN");
      expect(seen).not.toContain("MARGIN_SECRET_THING");
      expect(seen).toContain("PATH=");
    } finally {
      child.kill("SIGINT");
      await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 20_000))]);

      if (child.exitCode === null) child.kill("SIGKILL");
    }
  }, 60_000);
});
