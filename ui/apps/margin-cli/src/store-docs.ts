// What the store's rows look like once checked. A row that is not well formed is left out, never guessed at.
import { MessageRole, MessageType, type BlockPin, type CoreConversation, type CoreMessage } from "@margin/agent-core";
import { asNumber, asString, isRecord, type JsonObject, type JsonValue } from "./json.js";

const ROLES: readonly string[] = Object.values(MessageRole);
const TYPES: readonly string[] = Object.values(MessageType);
const FROMS: readonly BlockPin["from"][] = ["you", "assistant", "tool", "run", "web"];

function role(value: JsonValue | undefined): CoreMessage["role"] | null {
  const found = Object.values(MessageRole).find((r) => r === value);

  return found ?? null;
}

function type(value: JsonValue | undefined): CoreMessage["type"] | null {
  const found = Object.values(MessageType).find((t) => t === value);

  return found ?? null;
}

export function isRoleName(text: string): boolean {
  return ROLES.includes(text);
}

export function isTypeName(text: string): boolean {
  return TYPES.includes(text);
}

export function toCoreMessage(doc: JsonValue): CoreMessage | null {
  if (!isRecord(doc)) return null;

  const id = asString(doc.id);
  const convId = asString(doc.convId);
  const kind = type(doc.type);
  const speaker = role(doc.role);
  const timestamp = asNumber(doc.timestamp);

  if (id === undefined || convId === undefined || kind === null || speaker === null || timestamp === undefined) return null;

  const parent = doc.parent === null ? null : (asString(doc.parent) ?? null);
  const children = Array.isArray(doc.children) ? doc.children.flatMap((c) => (typeof c === "string" ? [c] : [])) : [];
  const message: CoreMessage = { children, content: asString(doc.content) ?? "", convId, id, parent, role: speaker, timestamp, type: kind };

  const thinking = asString(doc.thinking);
  const reasoning = asString(doc.reasoningContent);
  const toolCalls = asString(doc.toolCalls);
  const toolCallId = asString(doc.toolCallId);
  const kept = asNumber(doc.kept);
  const ledger = asString(doc.ledger);
  const manifest = asString(doc.manifest);
  const pinDelta = asString(doc.pinDelta);
  const pinSeen = asString(doc.pinSeen);

  if (thinking !== undefined) message.thinking = thinking;

  if (reasoning !== undefined) message.reasoningContent = reasoning;

  if (toolCalls !== undefined) message.toolCalls = toolCalls;

  if (toolCallId !== undefined) message.toolCallId = toolCallId;

  if (doc.isSynthetic === true) message.isSynthetic = true;

  if (kept !== undefined) message.kept = kept;

  if (ledger !== undefined) message.ledger = ledger;

  if (manifest !== undefined) message.manifest = manifest;

  if (pinDelta) message.pinDelta = pinDelta;

  if (pinSeen) message.pinSeen = pinSeen;

  return message;
}

export function toCoreConversation(row: JsonValue | undefined): CoreConversation | null {
  if (!isRecord(row)) return null;

  const id = asString(row.id);
  const name = asString(row.name);
  const lastModified = asNumber(row.lastModified);

  if (id === undefined || name === undefined || lastModified === undefined) return null;

  return { currNode: asString(row.currNode) || null, id, lastModified, name };
}

/** The pins of `GET /api/pins?conv=`: only the fields the pins block reads. */
export function toBlockPins(body: JsonValue): BlockPin[] {
  if (!isRecord(body) || !Array.isArray(body.pins)) return [];

  return body.pins.flatMap((item): BlockPin[] => {
    if (!isRecord(item)) return [];

    const { id, text, kind, from, tool } = item;
    const source = FROMS.find((f) => f === from);

    if (typeof id !== "string" || typeof text !== "string" || !source) return [];

    if (kind !== "hand" && kind !== "auto") return [];

    return [{ from: source, id, kind, text, tool: typeof tool === "string" ? tool : null }];
  });
}

export interface MessageDocInput {
  id: string;
  convId: string;
  role: CoreMessage["role"];
  type: CoreMessage["type"];
  content: string;
  parent: string | null;
  timestamp: number;
  kept?: number;
  toolCalls?: string;
  toolCallId?: string;
  pinDelta?: string;
  pinSeen?: string;
  /** the model that wrote an assistant message: its short name and the exact path the server reported */
  model?: string;
  modelPath?: string;
  /** a message the app writes itself (the working-directory note), not the person */
  synthetic?: boolean;
}

/** A message row the way the chat store keeps it (what DatabaseService.createMessageBranch writes). */
export function messageDoc(input: MessageDocInput): JsonObject {
  return {
    children: [],
    content: input.content,
    convId: input.convId,
    extra: [],
    id: input.id,
    parent: input.parent,
    role: input.role,
    timestamp: input.timestamp,
    toolCalls: input.toolCalls ?? "",
    ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
    ...(input.pinDelta ? { pinDelta: input.pinDelta } : {}),
    ...(input.pinSeen ? { pinSeen: input.pinSeen } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.modelPath ? { modelPath: input.modelPath } : {}),
    ...(input.synthetic ? { isSynthetic: true } : {}),
    type: input.type,
    ...(input.kept === undefined ? {} : { kept: input.kept }),
  };
}

/** The two fields that say which model wrote a message: the last segment of the path the server reported, and the path itself. */
export function modelFields(path: string | undefined): { model?: string; modelPath?: string } {
  const short = path?.split(/[\\/]/).pop();

  return path && short ? { model: short, modelPath: path } : {};
}
