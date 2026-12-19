// Writes a chat the way the app's DatabaseService does (createMessageBranch, createRootMessage): a message row, its parent's `children`, the
// conversation's `currNode` and `lastModified`. Used by `seed` and `ingest`; nothing here asks a model.
import { filterByLeafNodeId, MessageRole, MessageType, type CoreConversation, type CoreMessage } from "@margin/agent-core";
import { randomUUID } from "node:crypto";
import { asArray, isRecord, type JsonObject } from "./json.js";
import { formatCwdMessage } from "./cwd-note.js";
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
  /** a message the app writes itself (the working-directory note) */
  synthetic?: boolean;
  /** the pin note a user message carries (pins.ts takeDelta) */
  pinDelta?: string;
  pinSeen?: string;
  /** the model that wrote an assistant message: its short name and the exact path the server reported (modelNames in ask.ts) */
  model?: string;
  modelPath?: string;
}

export class ChatWriter {
  constructor(
    private readonly store: StoreClient,
    readonly convId: string,
  ) {}

  /** A new chat: the conversation row and its root message. Returns the root's id. */
  async create(name: string, timestamp: number, workspaceId?: string, cwd?: string): Promise<string> {
    const rootId = randomUUID();

    await this.store.putRows("messages", [messageDoc({ content: "", convId: this.convId, id: rootId, parent: null, role: MessageRole.SYSTEM, timestamp, type: MessageType.ROOT })]);
    const [stored] = await this.store.getRows("conversations", [this.convId]);

    await this.store.putRows("conversations", [{ ...stored, ...(cwd ? { cwd } : {}), currNode: rootId, id: this.convId, lastModified: timestamp, name, ...(workspaceId ? { workspaceId } : {}) }]);

    return rootId;
  }

  /**
   * A new chat as the app makes one on its first send (stores/conversations createConversation, stores/chat sendMessage): the conversation with a folder
   * of its own to work in (`cwd`: the one asked for, else the store's `<chat folder>/work`), the root message, the person's own system message when the settings
   * have one, and the working-directory note that tells the model where it works.
   */
  async start(options: { name: string; timestamp: number; workspaceId?: string; cwd?: string; noteFolder?: string; systemPrompt?: string; home: string | null }): Promise<string> {
    // the conversation is written first: the store gives it its workspace then, and the chat's folder is made inside that workspace
    await this.store.putRows("conversations", [{ currNode: "", id: this.convId, lastModified: options.timestamp, name: options.name, ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}) }]);

    const cwd = options.cwd ?? (await this.store.chatFolder(this.convId));
    const rootId = await this.create(options.name, options.timestamp, options.workspaceId, cwd);

    if (options.systemPrompt?.trim()) await this.append({ content: options.systemPrompt.trim(), role: MessageRole.SYSTEM, timestamp: options.timestamp, type: MessageType.SYSTEM });

    await this.append({ content: formatCwdMessage(options.noteFolder ?? cwd, options.home), role: MessageRole.USER, synthetic: true, timestamp: options.timestamp, type: MessageType.TEXT });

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
      synthetic: message.synthetic,
      pinDelta: message.pinDelta,
      pinSeen: message.pinSeen,
      model: message.model,
      modelPath: message.modelPath,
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
