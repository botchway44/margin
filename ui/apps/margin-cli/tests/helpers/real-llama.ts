// A real llama-server with no model, serving the file tools (as desktop/test/helpers/stack.mjs starts one): `/tools` is the app's real tool server.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "../../src/stack.js";

export interface RealLlama {
  url: string;
  stop(): Promise<void>;
}

export async function startRealLlama(tools: string): Promise<RealLlama> {
  const tmp = mkdtempSync(join(tmpdir(), "margin-cli-llama-"));
  const port = await freePort();

  mkdirSync(join(tmp, "models"));

  const child: ChildProcess = spawn("llama-server", ["--models-dir", join(tmp, "models"), "--port", String(port), "--tools", tools], { stdio: "ignore" });
  const url = `http://127.0.0.1:${port}`;
  const stop = async (): Promise<void> => {
    if (child.exitCode === null) {
      const exited = new Promise<void>((done) => child.once("exit", () => done()));

      child.kill("SIGTERM");
      await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 5000))]);
    }

    rmSync(tmp, { force: true, recursive: true });
  };

  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).ok) return { stop, url };
    } catch {
      // not up yet
    }

    await new Promise<void>((done) => setTimeout(done, 250));
  }

  await stop();

  throw new Error("llama-server did not start");
}
