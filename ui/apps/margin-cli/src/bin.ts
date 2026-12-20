#!/usr/bin/env node
import { ensureCleanEnv } from "./clean-env.js";
import { runCli } from "./cli.js";
import { programName } from "./program.js";
import { abortOnSignals } from "./signals.js";

// before anything else: a process that will run the shell, or start a store, must not hold the caller's secrets in its own environment (clean-env.ts)
const program = programName(process.argv[1]);
const refusal = ensureCleanEnv({ argv: process.argv, env: process.env, execArgv: process.execArgv, execPath: process.execPath, execve: process.execve?.bind(process) }, process.argv.slice(2));

if (refusal !== null) {
  process.stderr.write(`${program}: refused: ${refusal}\n`);
  process.exit(2);
}

const { signal, stopped } = abortOnSignals(process);

process.exitCode = await runCli(process.argv.slice(2), {
  defaultTraces: true,
  env: process.env,
  err: (text) => void process.stderr.write(text),
  out: (text) => void process.stdout.write(text),
  program,
  signal,
  stdin: process.stdin,
  stdinIsTTY: process.stdin.isTTY === true,
  stdout: process.stdout,
  stdoutIsTTY: process.stdout.isTTY === true,
  untilStopped: () => stopped,
});
