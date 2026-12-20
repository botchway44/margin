// Command-line parsing: `margin-cli <command> --flag value`. Every flag is declared with its kind, so a typo or a wrong kind is an error, not a silent default.

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** `optional`: `--flag` alone turns it on; `--flag VALUE` or `--flag=VALUE` also gives it a value (a next word that starts with `--` is not a value). */
export type FlagKind = "string" | "number" | "boolean" | "list" | "optional";
export type FlagSpec = Record<string, FlagKind>;

export class Flags {
  constructor(private readonly values: Map<string, string | number | boolean | string[]>) {}

  string(name: string): string | undefined {
    const value = this.values.get(name);

    return typeof value === "string" ? value : undefined;
  }

  require(name: string): string {
    const value = this.string(name);

    if (value === undefined || value === "") throw new UsageError(`--${name} is required`);

    return value;
  }

  number(name: string): number | undefined {
    const value = this.values.get(name);

    return typeof value === "number" ? value : undefined;
  }

  /** True when the flag was given in any form (an `optional` one with or without a value). */
  has(name: string): boolean {
    return this.values.has(name);
  }

  boolean(name: string): boolean {
    return this.values.get(name) === true;
  }

  list(name: string): string[] {
    const value = this.values.get(name);

    return Array.isArray(value) ? value : [];
  }

  /** What the run_start event records: every flag that was given. */
  entries(): Record<string, string | number | boolean | string[]> {
    return Object.fromEntries(this.values);
  }
}

/** the one usage line, under the name the person typed */
export function usageLine(specs: Record<string, FlagSpec>, program: string): string {
  return `usage: ${program} <${Object.keys(specs).join("|")}> [flags]`;
}

export interface Parsed {
  command: string;
  flags: Flags;
}

export function parseArgs(argv: readonly string[], specs: Record<string, FlagSpec>, program: string = "margin-cli"): Parsed {
  const [command, ...rest] = argv;

  if (!command || command.startsWith("-")) throw new UsageError(usageLine(specs, program));

  const spec = specs[command];

  if (!spec) throw new UsageError(`unknown command "${command}" (commands: ${Object.keys(specs).join(", ")})`);

  const values = new Map<string, string | number | boolean | string[]>();

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i] ?? "";

    if (!token.startsWith("--")) throw new UsageError(`unexpected argument "${token}"`);

    const [rawName = "", inline] = token.slice(2).split(/=(.*)/s, 2);
    const kind = spec[rawName];

    if (!kind) throw new UsageError(`unknown flag --${rawName} for ${command}`);

    if (kind === "boolean") {
      values.set(rawName, inline === undefined ? true : inline !== "false");

      continue;
    }

    if (kind === "optional") {
      const next = rest[i + 1];
      const value = inline ?? (next !== undefined && !next.startsWith("--") ? rest[++i] : undefined);

      values.set(rawName, value === undefined || value === "" ? true : value);

      continue;
    }

    const text = inline ?? rest[++i];

    if (text === undefined) throw new UsageError(`--${rawName} needs a value`);

    if (kind === "string") values.set(rawName, text);
    else if (kind === "list") values.set(rawName, [...asList(values.get(rawName)), text]);
    else {
      const number = Number(text);

      if (text.trim() === "" || !Number.isFinite(number)) throw new UsageError(`--${rawName} needs a number, got "${text}"`);

      values.set(rawName, number);
    }
  }

  return { command, flags: new Flags(values) };
}

function asList(value: string | number | boolean | string[] | undefined): string[] {
  return Array.isArray(value) ? value : [];
}
