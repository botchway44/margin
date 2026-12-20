// The --effort flag: the reasoning effort of the run. Only the three levels that carry a thinking token budget are allowed; anything else is a usage error.
import { UsageError } from "./args.js";

const LEVELS: ReadonlySet<string> = new Set(["low", "medium", "high"]);

// The value of --effort: undefined stays undefined (no budget), the three levels pass through, anything else is refused.
export function parseEffort(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;

  if (LEVELS.has(value)) return value;

  throw new UsageError("--effort must be low, medium or high");
}
