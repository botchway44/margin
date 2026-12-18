// `margin-cli seed`: conversations and messages written through the store with the timestamps given, parent/child links and `currNode`
// (what desktop/test/autocompact.mjs:31-32 does). No model, no hooks: what a store holds after an import.
import { MessageRole, MessageType } from "@margin/agent-core";
import { readFileSync } from "node:fs";
import { ChatWriter } from "./chat-writer.js";
import { DEFAULT_SETTINGS } from "./run-options.js";
import { chatTitle } from "./title.js";
import { asNumber, asString, isRecord, tryParseJson, type JsonValue } from "./json.js";
import type { StoreClient } from "./store-client.js";

export interface SeedMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

export interface SeedChat {
  id: string;
  name: string;
  /** when the chat was made: its root message's time (default: the first message's) */
  createdAt?: number;
  /** a project name: chats with the same name share one project, so search_chats finds across them */
  workspace?: string;
  messages: SeedMessage[];
}

function toSeedMessage(value: JsonValue, where: string): SeedMessage {
  if (!isRecord(value)) throw new Error(`${where}: a message must be an object`);

  const { role, content, timestamp } = value;
  const time = asNumber(timestamp);

  if (role !== "user" && role !== "assistant") throw new Error(`${where}: "role" must be user or assistant`);

  if (typeof content !== "string") throw new Error(`${where}: "content" must be text`);

  if (time === undefined) throw new Error(`${where}: "timestamp" (ms since epoch) is required`);

  return { content, role, timestamp: time };
}

/** One chat per line: {"id", "name"?, "workspace"?, "createdAt"?, "messages":[{"role","content","timestamp"}]}. */
export function parseSeedFile(text: string): SeedChat[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const row = tryParseJson(line);
      const where = `line ${index + 1}`;

      if (row === null || !isRecord(row)) throw new Error(`${where}: not a JSON object`);

      const id = asString(row.id);

      if (!id) throw new Error(`${where}: "id" is required`);

      const list = Array.isArray(row.messages) ? row.messages : [];

      const messages = list.map((m, at) => toSeedMessage(m, `${where} message ${at + 1}`));
      const first = messages.find((m) => m.role === "user");

      // no name given: the chat is named from its first message, as the app names a new chat (title.ts)
      return { createdAt: asNumber(row.createdAt), id, messages, name: asString(row.name) ?? (first ? chatTitle(first.content, DEFAULT_SETTINGS) : id), workspace: asString(row.workspace) };
    });
}

export function readSeedFile(path: string): SeedChat[] {
  return parseSeedFile(readFileSync(path, "utf8"));
}

export async function seedChats(store: StoreClient, chats: SeedChat[]): Promise<{ chats: number; messages: number }> {
  let messages = 0;
  const projects = new Map<string, string>();

  for (const chat of chats) {
    let workspaceId: string | undefined;

    if (chat.workspace) {
      workspaceId = projects.get(chat.workspace) ?? (await store.createProject(chat.workspace));
      projects.set(chat.workspace, workspaceId);
    }

    const writer = new ChatWriter(store, chat.id);

    await writer.create(chat.name, chat.createdAt ?? chat.messages[0]?.timestamp ?? Date.now(), workspaceId);

    for (const m of chat.messages) {
      await writer.append({ content: m.content, role: m.role === "user" ? MessageRole.USER : MessageRole.ASSISTANT, timestamp: m.timestamp, type: MessageType.TEXT });
      messages++;
    }
  }

  return { chats: chats.length, messages };
}
