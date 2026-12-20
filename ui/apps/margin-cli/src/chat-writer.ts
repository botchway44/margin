// Writes a chat the way the app's DatabaseService does (createMessageBranch, createRootMessage): a message row, its parent's `children`, the
// conversation's `currNode` and `lastModified`. Used by `seed` and `ingest`; nothing here asks a model.
import { filterByLeafNodeId, MessageRole, MessageType, type CoreConversation, type CoreMessage } from "@margin/agent-core";
import { randomUUID } from "node:crypto";
import { LOCKED_FIELDS } from "./row-patch.js";
import { StoreError } from "./store-http.js";
import type { JsonObject } from "./json.js";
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

/** What the person is told when the app moved the chat on while a reply was being saved (the reply is kept, as a side branch). */
export const SIDE_BRANCH_NOTICE = "the app moved this chat on; your reply was kept as a side branch";

export class ChatWriter {
  /** Set once a reply had to be kept as a side branch: the messages that follow hang under it, and the chat's current node stays where the app put it. */
  private sideHead: string | null = null;

  constructor(
    private readonly store: StoreClient,
    readonly convId: string,
    /** told once per side branch, so the chat can print it */
    private readonly onNotice: (text: string) => void = () => {},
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

  /** The chat's current branch, root left out (what the app reads as the active path; after a side branch, the side branch this writer is on). */
  async branch(): Promise<CoreMessage[]> {
    const conversation = await this.conversation();
    const all = await this.store.messagesOf([this.convId]);

    if (!conversation?.currNode) return [];

    return [...filterByLeafNodeId(all, this.sideHead ?? conversation.currNode, false)];
  }

  /**
   * Adds a message under the current node (or under the side branch this run is on) and moves the chat to it. Three small writes, none of which
   * replaces a whole row: the message is inserted, its id is appended to the parent's `children`, and `currNode` moves ONLY IF the chat is still where
   * it was read. If the app moved the chat on meanwhile, the reply stays as a side branch (`currNode` is left alone) and `onNotice` says so.
   */
  async append(message: NewMessage): Promise<CoreMessage> {
    const conversation = await this.conversation();

    if (!conversation?.currNode) throw new Error(`chat ${this.convId} does not exist or has no current node`);

    const parentId = this.sideHead ?? conversation.currNode;
    const doc = messageDoc({
      content: message.content,
      convId: this.convId,
      id: message.id ?? randomUUID(),
      kept: message.kept,
      parent: parentId,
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
    const id = String(doc.id);

    await this.store.addRows("messages", [doc]);

    const [linked] = await this.store.patchRows("messages", [{ append: { children: [id] }, id: parentId }]);

    if (linked !== 1) await this.gone(id, parentId);

    if (this.sideHead !== null) this.sideHead = id;
    else await this.moveTo(id, parentId, message.timestamp);

    const written = toCoreMessage(doc);

    if (!written) throw new Error("the message just written is not well formed");

    return written;
  }

  /** Changes fields of a stored message (a compaction node gets its ledger and manifest this way). */
  async update(id: string, fields: JsonObject): Promise<void> {
    const locked = Object.keys(fields).find((field) => LOCKED_FIELDS.includes(field));

    if (locked) throw new Error(`${locked} of message ${id} cannot be changed`);

    const [patched] = await this.store.patchRows("messages", [{ id, set: fields }]);

    if (patched !== 1) throw new Error(`message ${id} is missing`);
  }

  /** Moves the chat to `nodeId` if it is still at `from`; if the app moved it on, the new node stays a side branch. */
  private async moveTo(nodeId: string, from: string, timestamp: number): Promise<void> {
    let patched: number | undefined;

    try {
      [patched] = await this.store.patchRows("conversations", [{ expect: { currNode: from }, id: this.convId, set: { currNode: nodeId, lastModified: timestamp } }]);
    } catch (error) {
      if (!(error instanceof StoreError) || error.status !== 409) throw error;

      this.sideHead = nodeId;
      this.onNotice(SIDE_BRANCH_NOTICE);

      return;
    }

    if (patched !== 1) await this.gone(nodeId, from);
  }

  /** The chat or the message's parent is not there any more: the message just added is taken back out, and the person is told. */
  private async gone(addedId: string, parentId: string): Promise<never> {
    await this.store.patchRows("messages", [{ id: parentId, remove: { children: [addedId] } }]);
    await this.store.deleteRows("messages", [addedId]);

    throw new Error("this chat was deleted in the app");
  }
}
