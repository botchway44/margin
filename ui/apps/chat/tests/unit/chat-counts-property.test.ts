// C-284: whatever the person does to a chat of any length, the branch the counts see equals the real branch:
// ids unique, the system prompt there only if it is really on the branch, and the order right.

import type { PathRequest } from '#lib/services/chat-path.service.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import { FakeChatDb } from './helpers/fake-chat-db';
import { describe, expect, it, vi } from 'vitest';

const db = new FakeChatDb();

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: new Proxy(
		{},
		{ get: (_t, name: string) => (db.service as Record<string, unknown>)[name] }
	)
}));
vi.mock('#lib/services/chat-path.service.ts', () => ({
	CHAT_PAGE_SIZE: 50,
	fetchPathPage: async (conv: string, request: object) => db.fetchPage(conv, request as PathRequest)
}));

import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';

function rng(seed: number): () => number {
	let a = seed;

	return () => {
		a = (a + 0x6d2b79f5) | 0;

		let t = Math.imul(a ^ (a >>> 15), 1 | a);

		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

let forks = 0;

function child(parent: string, id: string): DatabaseMessage {
	const made = {
		children: [],
		content: id,
		convId: 'long',
		id,
		parent,
		role: db.messages.get(parent)?.role === 'user' ? 'assistant' : 'user',
		timestamp: 9000 + ++forks,
		toolCalls: '',
		type: 'text'
	} as DatabaseMessage;

	db.messages.set(id, made);
	db.messages.get(parent)?.children.push(id);

	return made;
}

const STEPS = [
	'older',
	'older',
	'switch',
	'edit',
	'delete',
	'regenerate',
	'tip',
	'addSystem',
	'removeSystem'
] as const;

async function step(kind: (typeof STEPS)[number], r: () => number): Promise<void> {
	const path = db.path();
	const tip = path.at(-1);

	switch (kind) {
		case 'older':
			await conversationsStore.paging.loadOlder();

			return;
		case 'switch': {
			const at = path.filter((m) => m.role !== 'system');

			if (at.length === 0) return;

			let parent = at[Math.floor(r() * at.length)].id;
			const firstId = `f${++forks}`;

			for (let n = 0; n < 1 + Math.floor(r() * 60); n++)
				parent = child(parent, n ? `f${forks}_${n}` : firstId).id;

			await db.service.updateCurrentNode('long', parent);
			await conversationsStore.refreshActiveMessages();

			return;
		}
		case 'edit': {
			if (!tip) return;

			const m = path[Math.floor(r() * path.length)];

			await db.service.updateMessage(m.id, { content: `edited ${forks++}` });
			await conversationsStore.refreshActiveMessages();

			return;
		}
		case 'delete': {
			if (!tip || tip.role === 'system' || path.length < 2) return;

			await db.service.deleteMessageCascading('long', tip.id);
			await conversationsStore.refreshActiveMessages();

			return;
		}
		case 'regenerate': {
			if (!tip?.parent || tip.role === 'system') return;

			const alt = child(tip.parent, `g${++forks}`);

			await db.service.updateCurrentNode('long', alt.id);
			await conversationsStore.refreshActiveMessages();

			return;
		}
		case 'tip': {
			if (!tip) return;

			const made = await db.service.createMessageBranch(
				{ ...child(tip.id, `t${++forks}`), children: [] } as Omit<DatabaseMessage, 'id'>,
				tip.id
			);

			// createMessageBranch made its own copy: drop the helper's, keep one message on the branch
			db.messages.delete(`t${forks}`);
			db.messages.get(tip.id)!.children = db.messages
				.get(tip.id)!
				.children.filter((c) => c !== `t${forks}`);
			conversationsStore.addMessageToActive(made);

			return;
		}
		case 'addSystem':
			await chatStore.addSystemPrompt();

			return;
		case 'removeSystem': {
			const sys = path.find((m) => m.role === 'system');

			if (!sys || path.length < 3) return;

			await chatStore.removeSystemPromptPlaceholder(sys.id);

			return;
		}
	}
}

describe('the counts equal the real branch after any sequence of steps', () => {
	it('120 seeded sequences of 14 steps over chats of 0 to 170 messages', async () => {
		let steps = 0;

		for (let seed = 1; seed <= 120; seed++) {
			const r = rng(seed);
			const size = [0, 1, 5, 49, 50, 51, 100, 170][Math.floor(r() * 8)];

			db.messages.clear();
			db.seed(size, { system: r() < 0.5, compactionAt: size > 10 && r() < 0.3 ? 8 : undefined });
			expect(await conversationsStore.loadConversation('long')).toBe(true);
			await conversationsStore.branchAboveReady();

			for (let n = 0; n < 14; n++) {
				const kind = STEPS[Math.floor(r() * STEPS.length)];

				await step(kind, r);
				await conversationsStore.branchAboveReady();
				steps++;

				const got = conversationsStore.branchForCounts.map((m) => m.id);
				const real = db.path().map((m) => m.id);

				expect(got, `seed ${seed} step ${n} ${kind} (size ${size})`).toEqual(real);
			}
		}

		expect(steps).toBe(1680);
	}, 60000);
});
