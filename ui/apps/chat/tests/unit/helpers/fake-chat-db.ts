// An in-memory chat (messages and one conversation) that stands in for DatabaseService and for the store's path page, so a test can
// hold a long chat, open it the way the app does (the newest page only) and then act on it.
import type { PathPage, PathRequest } from '#lib/services/chat-path.service.ts';
import type { DatabaseConversation, DatabaseMessage } from '#lib/types/database.js';

export class FakeChatDb {
	conversation: DatabaseConversation = {
		currNode: null,
		id: 'long',
		lastModified: 1000,
		name: 'long'
	};
	/** What the store's path page answers: the newest `limit` messages of the current branch. */
	readonly fetchPage = async (_conv: string, request: PathRequest): Promise<PathPage> => {
		const path = this.path();
		const end = request.cursor ? path.findIndex((m) => m.id === request.cursor) + 1 : path.length;
		const start = Math.max(0, end - (request.limit ?? 50));

		return {
			hasMore: start > 0,
			items: path.slice(start, end),
			leaf: this.conversation.currNode,
			nextCursor: start > 0 ? path[start - 1].id : null,
			siblings: {},
			system: request.cursor ? null : (path.find((m) => m.role === 'system') ?? null)
		};
	};
	readonly messages = new Map<string, DatabaseMessage>();

	readonly service = {
		/** A new, empty chat (the fake keeps its one conversation row; the store only needs the answer). */
		createConversation: async (name: string): Promise<DatabaseConversation> => ({
			currNode: null,
			id: 'fresh',
			lastModified: 1,
			name
		}),
		createMessageBranch: async (
			message: Omit<DatabaseMessage, 'id'>,
			parentId: string | null
		): Promise<DatabaseMessage> => {
			const made = {
				...message,
				children: [],
				id: `n${++this.counter}`,
				parent: parentId,
				toolCalls: message.toolCalls ?? ''
			} as DatabaseMessage;

			this.messages.set(made.id, made);

			if (parentId) this.messages.get(parentId)?.children.push(made.id);

			this.conversation = { ...this.conversation, currNode: made.id };

			return made;
		},
		createRootMessage: async (): Promise<string> => 'root',
		createSystemMessage: async (
			convId: string,
			content: string,
			parentId: string
		): Promise<DatabaseMessage> => {
			const made = {
				children: [],
				content,
				convId,
				id: `n${++this.counter}`,
				parent: parentId,
				role: 'system',
				timestamp: Date.now(),
				type: 'system'
			} as DatabaseMessage;

			this.messages.set(made.id, made);
			this.messages.get(parentId)?.children.push(made.id);

			// a chat with nothing yet ends at its system prompt
			if (this.conversation.currNode === parentId)
				this.conversation = { ...this.conversation, currNode: made.id };

			return made;
		},
		deleteMessage: async (id: string): Promise<void> => {
			const gone = this.messages.get(id);

			this.messages.delete(id);

			if (gone?.parent) {
				const parent = this.messages.get(gone.parent);

				if (parent) parent.children = parent.children.filter((c) => c !== id);
			}
		},
		deleteMessageCascading: async (_convId: string, id: string): Promise<void> => {
			const doomed = [id];

			for (let at = 0; at < doomed.length; at++)
				doomed.push(...(this.messages.get(doomed[at])?.children ?? []));

			const first = this.messages.get(id);
			const parent = first?.parent ? this.messages.get(first.parent) : undefined;

			for (const gone of doomed) this.messages.delete(gone);

			if (parent) {
				parent.children = parent.children.filter((c) => c !== id);
				this.conversation = { ...this.conversation, currNode: parent.id };
			}
		},
		getConversation: async (): Promise<DatabaseConversation> => this.conversation,
		getConversationMessages: async (): Promise<DatabaseMessage[]> =>
			[...this.messages.values()].map((m) => ({ ...m, children: [...m.children] })),
		updateConversation: async (
			_id: string,
			updates: Partial<DatabaseConversation>
		): Promise<void> => {
			this.conversation = { ...this.conversation, ...updates };
		},
		updateCurrentNode: async (_id: string, nodeId: string): Promise<void> => {
			this.conversation = { ...this.conversation, currNode: nodeId };
		},
		updateMessage: async (id: string, updates: Partial<DatabaseMessage>): Promise<void> => {
			const found = this.messages.get(id);

			if (found) this.messages.set(id, { ...found, ...updates });
		}
	};

	private counter = 0;

	/** The path from the conversation's current node up to the root, root excluded, oldest first. */
	path(): DatabaseMessage[] {
		const out: DatabaseMessage[] = [];

		for (
			let node = this.messages.get(this.conversation.currNode ?? '');
			node;
			node = node.parent ? this.messages.get(node.parent) : undefined
		) {
			if (node.type !== 'root') out.unshift(node);
		}

		return out;
	}

	/** root -> [system] -> m1 ... m<count>, alternating user and assistant, the chat's current node the last one. `kept` sets how many steps the compaction node keeps as written. */
	seed(count: number, options: { system?: boolean; compactionAt?: number; kept?: number } = {}): void {
		const add = (
			id: string,
			parent: string | null,
			role: string,
			type: string,
			content: string
		) => {
			this.messages.set(id, {
				children: [],
				content,
				convId: this.conversation.id,
				id,
				parent,
				role,
				timestamp: this.messages.size + 1,
				toolCalls: '',
				type
			} as DatabaseMessage);

			if (parent) this.messages.get(parent)?.children.push(id);
		};

		add('root', null, 'system', 'root', '');

		let last = 'root';

		if (options.system) {
			add('sys', 'root', 'system', 'system', 'You are terse.');
			last = 'sys';
		}

		for (let n = 1; n <= count; n++) {
			const id = `m${String(n).padStart(4, '0')}`;
			const compaction = options.compactionAt === n;

			add(
				id,
				last,
				n % 2 ? 'user' : 'assistant',
				compaction ? 'compaction' : 'text',
				compaction ? 'SUMMARY of everything before' : `text ${n} ${'x'.repeat(1500)}`
			);

			// how many of the last steps before it the summary keeps as written (the model sees them after the summary)
			if (compaction && options.kept !== undefined) this.messages.get(id)!.kept = options.kept;
			last = id;
		}

		this.conversation = { ...this.conversation, currNode: last };
	}
}
