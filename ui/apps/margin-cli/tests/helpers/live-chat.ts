// Runs `margin chat` against the in-process live store of helpers/live-fetch.ts: a fake home folder with a ui-token, a scripted model, the builder double, and the
// plain loop on a PassThrough "terminal". Nothing here reaches a real port.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { CliDeps } from "../../src/cli.js";
import { runCli } from "../../src/cli.js";
import { builderDouble } from "./builder-double.js";
import { installLiveFetch, type LiveFake } from "./live-fetch.js";
import { startScriptedModel, type ScriptedModel, type Step } from "./scripted-model.js";
import type { Answer, Seen } from "./fake-store.js";
import type { JsonObject } from "../../src/json.js";

export const TOKEN = "LIVE-TOKEN-0123456789abcdef";

export interface LiveChat {
  root: string;
  home: string;
  data: string;
  proj: string;
  /** <data>/chats/c/work: the chat's own folder inside the live data folder */
  chatFolder: string;
  live: LiveFake;
  model: ScriptedModel;
  out: string[];
  err: string[];
  close(): Promise<void>;
  /** types `lines` and `/quit`, runs `margin chat <args>` and returns the exit code */
  chat(args: string[], lines: string[], extra?: Partial<CliDeps>): Promise<number>;
}

export async function startLiveChat(options: { token?: string | null; mode?: number; overrides?: Record<string, Answer | ((seen: Seen) => Answer)>; steps?: Step[] } = {}): Promise<LiveChat> {
  const root = mkdtempSync(join(tmpdir(), "margin-live-chat-"));
  const home = join(root, "home");
  const data = join(home, ".margin");
  const proj = join(root, "proj");
  const chatFolder = join(data, "chats", "c", "work");

  for (const dir of [data, proj, chatFolder]) mkdirSync(dir, { recursive: true });

  if (options.token !== null) {
    const file = join(data, "ui-token");

    writeFileSync(file, `${options.token ?? TOKEN}\n`);
    chmodSync(file, options.mode ?? 0o600);
  }

  const live = await installLiveFetch(chatFolder, { "GET /api/memory": { body: { allowed: [chatFolder], dataDir: data } }, ...options.overrides });
  const names = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
  const definitions = names.map((name): JsonObject => ({ function: { description: name, name, parameters: { properties: {}, type: "object" } }, type: "function" }));
  const model = await startScriptedModel(options.steps ?? [{ text: "hello from the model" }], { definitions });
  const out: string[] = [];
  const err: string[] = [];

  return {
    chat: async (args, lines, extra = {}) => {
      const stdin = new PassThrough();
      const deps: CliDeps = {
        builder: builderDouble(), cwd: proj, defaultTraces: true, env: { TERM: "dumb" }, err: (t) => void err.push(t), home, liveFolders: [data], out: (t) => void out.push(t),
        stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: () => Promise.resolve(), ...extra,
      };

      for (const line of [...lines, "/quit"]) stdin.write(`${line}\n`);

      return runCli(["chat", "--model", model.url, "--window", "8000", ...args], deps);
    },
    chatFolder,
    close: async () => {
      live.restore();
      await live.fake.store.close();
      await model.close();
      rmSync(root, { force: true, recursive: true });
    },
    data,
    err,
    home,
    live,
    model,
    out,
    proj,
    root,
  };
}
