#!/usr/bin/env node
import { runCli } from "./cli.js";
import { abortOnSignals } from "./signals.js";

const { signal, stopped } = abortOnSignals(process);

process.exitCode = await runCli(process.argv.slice(2), {
  err: (text) => void process.stderr.write(text),
  out: (text) => void process.stdout.write(text),
  signal,
  stdin: process.stdin,
  stdinIsTTY: process.stdin.isTTY === true,
  stdoutIsTTY: process.stdout.isTTY === true,
  untilStopped: () => stopped,
});
