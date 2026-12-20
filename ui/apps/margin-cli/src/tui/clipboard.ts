// `/copy`: the last answer (cleaned text) to the system clipboard, by a program the person already has. Called only by that command. No shell is used.
import { spawnSync } from "node:child_process";

export type CopyResult = { ok: true; tool: string } | { ok: false };
/** runs a program with `input` on its stdin: "ok", "missing" (not installed) or "failed" */
export type RunProgram = (command: string, args: string[], input: string) => "ok" | "missing" | "failed";

const realRun: RunProgram = (command, args, input) => {
  const result = spawnSync(command, args, { input, stdio: ["pipe", "ignore", "ignore"], timeout: 5000 });

  if (result.error !== undefined) return "code" in result.error && result.error.code === "ENOENT" ? "missing" : "failed";

  return result.status === 0 ? "ok" : "failed";
};

export function clipboardPrograms(platform: NodeJS.Platform): Array<[string, string[]]> {
  return platform === "darwin"
    ? [["pbcopy", []]]
    : [
        ["wl-copy", []],
        ["xclip", ["-selection", "clipboard"]],
      ];
}

export function copyToClipboard(text: string, platform: NodeJS.Platform = process.platform, run: RunProgram = realRun): CopyResult {
  for (const [command, args] of clipboardPrograms(platform)) {
    if (run(command, args, text) === "ok") return { ok: true, tool: command };
  }

  return { ok: false };
}
