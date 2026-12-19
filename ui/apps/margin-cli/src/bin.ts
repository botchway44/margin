#!/usr/bin/env node
import { runCli } from "./cli.js";

const stopped = new Promise<void>((done) => {
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];

  for (const signal of signals) process.once(signal, () => done());
});

process.exitCode = await runCli(process.argv.slice(2), {
  err: (text) => void process.stderr.write(text),
  out: (text) => void process.stdout.write(text),
  stdin: process.stdin,
  stdinIsTTY: process.stdin.isTTY === true,
  stdoutIsTTY: process.stdout.isTTY === true,
  untilStopped: () => stopped,
});
