// Writes a chat the way the app's DatabaseService does (createMessageBranch, createRootMessage): a message row, its parent's `children`, the
// conversation's `currNode` and `lastModified`. Used by `seed` and `ingest`; nothing here asks a model.
import { filterByLeafNodeId, MessageRole, MessageType, type CoreConversation, type CoreMessage } from "@margin/agent-core";
import { randomUUID } from "node:crypto";
import { asArray, isRecord, type JsonObject } from "./json.js";
import type { StoreClient } from "./store-client.js";
import { messageDoc, toCoreMessage } from "./store-docs.js";

export interface NewMessage {
  role: CoreMessage["role"];
  type?: CoreMessage["type"];
  content: string;
  timestamp: number;
  kept?: number;
  id?: string;
  /** an assistant step's calls, as JSON text (the app's `toolCalls` field) */
  toolCalls?: string;
  /** the call a tool message answers */
  toolCallId?: string;
  /** the pin note a user message carries (pins.ts takeDelta) */
  pinDelta?: string;
  pinSeen?: string;
}

export class ChatWriter {
  constructor(
    private readonly store: StoreClient,
    readonly convId: string,
  ) {}

  /** A new chat: the conversation row and its root message. Returns the root's id. */
  async create(name: string, timestamp: number, workspaceId?: string): Promise<string> {
    const rootId = randomUUID();

    await this.store.putRows("messages", [messageDoc({ content: "", convId: this.convId, id: rootId, parent: null, role: MessageRole.SYSTEM, timestamp, type: MessageType.ROOT })]);
    await this.store.putRows("conversations", [{ currNode: rootId, id: this.convId, lastModified: timestamp, name, ...(workspaceId ? { workspaceId } : {}) }]);

    return rootId;
  }

  async conversation(): Promise<CoreConversation | null> {
    return this.store.conversation(this.convId);
  }

  /** The chat's current branch, root left out (what the app reads as the active path). */
  async branch(): Promise<CoreMessage[]> {
    const conversation = await this.conversation();
    const all = await this.store.messagesOf([this.convId]);

    if (!conversation?.currNode) return [];

    return [...filterByLeafNodeId(all, conversation.currNode, false)];
  }

  /** Adds a message under the current node and moves the chat to it. */
  async append(message: NewMessage): Promise<CoreMessage> {
    const conversation = await this.conversation();

    if (!conversation?.currNode) throw new Error(`chat ${this.convId} does not exist or has no current node`);

    const doc = messageDoc({
      content: message.content,
      convId: this.convId,
      id: message.id ?? randomUUID(),
      kept: message.kept,
      parent: conversation.currNode,
      role: message.role,
      timestamp: message.timestamp,
      pinDelta: message.pinDelta,
      pinSeen: message.pinSeen,
      toolCallId: message.toolCallId,
      toolCalls: message.toolCalls,
      type: message.type ?? MessageType.TEXT,
    });
    const [parentRow] = await this.store.getRows("messages", [conversation.currNode]);

    if (!parentRow) throw new Error(`message ${conversation.currNode} is missing`);

    const children = [...asArray(parentRow.children), String(doc.id)];

    await this.store.putRows("messages", [doc, { ...parentRow, children }]);
    await this.setCurrent(String(doc.id), message.timestamp);

    const written = toCoreMessage(doc);

    if (!written) throw new Error("the message just written is not well formed");

    return written;
  }

  /** Changes fields of a stored message (a compaction node gets its ledger and manifest this way). */
  async update(id: string, fields: JsonObject): Promise<void> {
    const [row] = await this.store.getRows("messages", [id]);

    if (!row || !isRecord(row)) throw new Error(`message ${id} is missing`);

    await this.store.putRows("messages", [{ ...row, ...fields }]);
  }

  private async setCurrent(nodeId: string, timestamp: number): Promise<void> {
    const [row] = await this.store.getRows("conversations", [this.convId]);

    if (row) await this.store.putRows("conversations", [{ ...row, currNode: nodeId, lastModified: Math.max(timestamp, Number(row.lastModified) || 0) }]);
  }
}
