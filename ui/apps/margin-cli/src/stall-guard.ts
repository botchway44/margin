// A second, cheap guard for loops the repeat guard (agent-core loop-guard.ts) does not see: it looks at what tool calls GIVE BACK, not at what they were asked.
// The repeat guard needs the same tool with the same arguments inside a 12-call window. A model that varies a trivial detail ("paris", "paris ", "Paris") or
// cycles through more than 12 different calls gets past it while every result is one it has seen before. After STALL_LIMIT results in a row that were already
// seen earlier in this run, the run ends with exit "stalled". One new result resets the count, so a run whose results change never trips it.
const STALL_LIMIT = 25;

function hash(text: string): string {
  let h = 5381;

  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;

  return `${text.length}:${h}`;
}

export { STALL_LIMIT };

/** Results that say nothing about progress by themselves: a write or edit reports only its path, and a silent command only its exit code. 26 edits in a row, or a run of mkdir / sed / git add, repeat them legitimately: they neither count nor reset. */
const NEUTRAL_TOOLS = new Set(["write_file", "edit_file"]);
const SILENT_SHELL_RESULT = "[exit code 0]";

function neutral(toolName: string, result: string): boolean {
  return NEUTRAL_TOOLS.has(toolName) || (toolName === "exec_shell_command" && result.trim() === SILENT_SHELL_RESULT);
}

export class StallGuard {
  private seen = new Set<string>();
  private inRow = 0;

  /** Forget everything seen: the model lost its old results (a compaction), so reading them again is not a stall. */
  reset(): void {
    this.seen.clear();
    this.inRow = 0;
  }

  /** Tell it what a call gave back; true when the run should stop. */
  record(toolName: string, result: string): boolean {
    if (neutral(toolName, result)) return false;

    const key = hash(result);

    if (this.seen.has(key)) this.inRow++;
    else {
      this.seen.add(key);
      this.inRow = 0;
    }

    return this.inRow >= STALL_LIMIT;
  }
}
