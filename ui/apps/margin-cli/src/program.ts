// The name this process answers to: `margin`, or `margin-cli` (the alias, and what anything else counts as: `node dist/bin.js ...` keeps today's words).
import { basename } from "node:path";

export type Program = "margin" | "margin-cli";

export function programName(argv1: string | undefined): Program {
  return argv1 !== undefined && basename(argv1) === "margin" ? "margin" : "margin-cli";
}
