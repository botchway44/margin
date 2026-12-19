// The shipped bin, a SIGINT in the middle of a shell run: the run stops, the shell's folder is closed and its commands are stopped. A FAKE store and a slow
// scripted model: no real store, no sandbox, nothing is executed. Needs `npm run build` (dist/bin.js).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JsonObject } from "../../src/json.js";
import { askStore, type AskStore } from "../helpers/ask-store.js";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

const BIN = join(import.meta.dirname, "../../dist/bin.js");
const names = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
const definition = (name: string): JsonObject => ({ function: { description: name, name, parameters: { properties: {}, type: "object" } }, type: "function" });

let work: string;
let model: ScriptedModel;
let fake: AskStore;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-sigint-"));
  mkdirSync(join(work, "proj"));
  model = await startScriptedModel([], { chatDelayMs: 60_000, definitions: names.map(definition) });
  fake = await askStore(join(work, "chat"));
});

afterAll(async () => {
  await fake?.store.close();
  await model?.close();
  rmSync(work, { force: true, recursive: true });
});

describe.skipIf(!existsSync(BIN))("SIGINT during `ask --tools shell`", () => {
  it("ends the run with the folder closed and the leftover job stopped, and the process exits by itself", async () => {
    fake.jobs.push(7);

    const child = spawn(process.execPath, [BIN, "ask", "--tools", "shell", "--folder", join(work, "proj"), "--shell-approval", "auto", "--store", fake.store.url, "--model", model.url, "--conv", "sig1", "--question", "go", "--window", "8000"], { stdio: ["ignore", "pipe", "pipe"] });
    const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
    let stderr = "";

    child.stderr.on("data", (chunk) => void (stderr += String(chunk)));

    // the run is in the middle of the (slow) model call once the folder is open and the model was asked
    for (let i = 0; i < 100 && !(fake.opened() !== null && model.chats.length > 0); i++) await new Promise<void>((done) => setTimeout(done, 100));

    expect(fake.opened()).not.toBeNull(); // the positive control: the run really was in progress
    child.kill("SIGINT");

    const code = await Promise.race([exited, new Promise<"hung">((done) => setTimeout(() => done("hung"), 20_000))]);

    if (code === "hung") child.kill("SIGKILL");

    expect(code, stderr).not.toBe("hung");
    expect(fake.opened()).toBeNull();
    expect(fake.jobs).toEqual([]);
  }, 60_000);
});
