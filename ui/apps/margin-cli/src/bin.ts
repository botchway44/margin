#!/usr/bin/env node
import { runCli } from "./cli.js";

const stopped = new Promise<void>((done) => {
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => done());
});

process.exitCode = await runCli(process.argv.slice(2), {
  err: (text) => void process.stderr.write(text),
  out: (text) => void process.stdout.write(text),
  untilStopped: () => stopped,
});
