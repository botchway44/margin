// The versions run_start records: this CLI, the core it was built with, Node.
import { readFileSync } from "node:fs";
import { asString, isRecord, tryParseJson } from "./json.js";

function versionOf(url: URL): string {
  try {
    const body = tryParseJson(readFileSync(url, "utf8"));

    return (body !== null && isRecord(body) ? asString(body.version) : undefined) ?? "unknown";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "unknown";

    throw error;
  }
}

export function versions(): { cli: string; agentCore: string; node: string } {
  // dist/versions.js and src/versions.ts both sit one folder below the package
  const cli = versionOf(new URL("../package.json", import.meta.url));
  const core = versionOf(new URL("../package.json", import.meta.resolve("@margin/agent-core")));

  return { agentCore: core, cli, node: process.version };
}
