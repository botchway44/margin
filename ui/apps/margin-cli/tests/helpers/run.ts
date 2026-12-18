// Runs one command line in-process and collects what it printed.
import { runCli, type CliDeps } from "../../src/cli.js";
import { parseJson, isRecord, type JsonObject } from "../../src/json.js";

export interface Ran {
  code: number;
  events: JsonObject[];
  stdout: string;
  stderr: string;
}

export async function run(argv: string[], deps: Partial<CliDeps> = {}): Promise<Ran> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, { err: (t) => void (stderr += t), out: (t) => void (stdout += t), untilStopped: () => Promise.resolve(), ...deps });
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const row = parseJson(line);

      return isRecord(row) ? [row] : [];
    });

  return { code, events, stderr, stdout };
}
