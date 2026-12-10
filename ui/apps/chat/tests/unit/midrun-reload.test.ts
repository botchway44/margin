import { MessageRole } from '#lib/enums/index.ts';
import { MidRunPersistence, type PersistDeps } from '#lib/services/midrun-persist.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { fitToContext, rememberStubs, resetTrimMemory, stubbedKeysIn } from '#lib/utils/context-fit.ts';
import { MidRunCompactor, type MidRunDeps } from '#lib/utils/midrun-compaction.ts';
import { beforeEach, describe, expect, it } from 'vitest';

const K = 3500;
let n = 0;
const msg = (role: string, chars: number, extra: object = {}) => ({ content: 'x'.repeat(chars), role, ...extra }) as unknown as ApiChatMessageData;
function step(chars: number): ApiChatMessageData[] {
	const id = `call${++n}`;

	return [msg('assistant', 35, { tool_calls: [{ function: { arguments: '{}', name: 'read_file' }, id, type: 'function' }] }), msg('tool', chars, { tool_call_id: id })];
}
// distinct text per result, so a stub key is not shared by accident
const distinct = (messages: ApiChatMessageData[]) => messages.map((m, i) => (m.role === MessageRole.TOOL ? ({ ...m, content: `r${i}` + (m.content as string) } as ApiChatMessageData) : m));
const run = (steps: number, chars: number) => distinct([msg('system', 350), msg('user', 350), ...Array.from({ length: steps }, () => step(chars)).flat()]);

/** A fake chat record store (what the conversation row holds) shared by "before" and "after the reload" */
function db() {
	const row: { branch: string[]; currNode: string | null; midRun?: object | null } = { branch: ['u1', 'a1'], currNode: 'a1' };
	const deps: PersistDeps = {
		branch: async () => ({ ids: new Set(row.branch), last: row.branch.at(-1) ?? null }),
		read: async () => ({ currNode: row.currNode, midRun: row.midRun }),
		write: async (_id, value) => {
			row.midRun = value ? JSON.parse(JSON.stringify(value)) : undefined; // a real round trip through JSON
		}
	};

	return { deps, row };
}

function compactor(summaries: { count: number }, persist: MidRunPersistence): MidRunCompactor {
	const deps: MidRunDeps = {
		enabled: () => true,
		extraTokens: () => 0,
		onSaved: (convId, c) => persist.saveCompaction(convId, c),
		summarize: async () => {
			summaries.count++;

			return 'the summary of the earlier steps';
		},
		windowTokens: () => 20000
	};

	return new MidRunCompactor(deps);
}

beforeEach(() => resetTrimMemory());

describe('a reload in the middle of a run', () => {
	it('reuses the saved summary: zero extra summary requests, and the request is the same bytes', async () => {
		const { deps } = db();
		const persist = new MidRunPersistence(deps);
		const summaries = { count: 0 };
		const messages = run(12, 3 * K);
		const before = compactor(summaries, persist);
		const sentBefore = await before.prepare('c1', messages);

		expect(summaries.count).toBe(1);
		expect(sentBefore.length).toBeLessThan(messages.length);

		// the tab is reloaded: a new compactor, the same stored chat, the run's messages rebuilt from it
		const saved = await new MidRunPersistence(deps).load('c1');
		const after = compactor(summaries, new MidRunPersistence(deps));

		expect(saved?.compaction).toBeDefined();
		expect(after.restore('c1', messages.map((m) => ({ ...m })), saved!.compaction!)).toBe(true);

		const sentAfter = await after.prepare('c1', messages);

		expect(summaries.count).toBe(1); // no new summary request
		expect(JSON.stringify(sentAfter)).toBe(JSON.stringify(sentBefore)); // byte for byte
	});

	it('without the saved state a reload summarizes again (the cost this slice removes)', async () => {
		const { deps } = db();
		const summaries = { count: 0 };
		const messages = run(12, 3 * K);

		await compactor(summaries, new MidRunPersistence(deps)).prepare('c1', messages);
		await compactor(summaries, new MidRunPersistence(deps)).prepare('c1', messages);

		expect(summaries.count).toBe(2);
	});

	it('does not restore when the replaced messages changed (an edit), or the list is shorter', async () => {
		const { deps } = db();
		const summaries = { count: 0 };
		const messages = run(12, 3 * K);

		await compactor(summaries, new MidRunPersistence(deps)).prepare('c1', messages);
		const saved = (await new MidRunPersistence(deps).load('c1'))!.compaction!;
		const edited = messages.map((m, i) => (i === 4 ? ({ ...m, content: 'changed' } as ApiChatMessageData) : m));

		expect(compactor(summaries, new MidRunPersistence(deps)).restore('c1', edited, saved)).toBe(false);
		expect(compactor(summaries, new MidRunPersistence(deps)).restore('c1', messages.slice(0, 6), saved)).toBe(false);
	});

	it('the stubbed results come back as the same stubs, so the request prefix is the same bytes', async () => {
		const { deps } = db();
		const persist = new MidRunPersistence(deps);
		const messages = run(14, 3 * K);
		const sentBefore = fitToContext(messages, 20000);
		const keys = stubbedKeysIn(messages);

		expect(keys.length).toBeGreaterThan(3);
		await persist.saveStubs('c1', keys);

		resetTrimMemory(); // the reload forgets the in-memory set
		const loaded = await new MidRunPersistence(deps).load('c1');

		rememberStubs(loaded!.stubbed);

		// a shorter limit would not stub these again by itself: only the remembered set does
		const sentAfter = fitToContext(messages, 10_000_000);

		expect(JSON.stringify(sentAfter)).toBe(JSON.stringify(sentBefore));
	});

	it('stubs of one chat are not carried to a message list that does not hold those results', async () => {
		const mine = run(14, 3 * K);

		fitToContext(mine, 20000);
		const keys = stubbedKeysIn(mine);

		resetTrimMemory();
		rememberStubs(keys);

		const other = run(14, 3 * K); // another chat: other tool call ids and text

		expect(stubbedKeysIn(other)).toEqual([]);
		expect(fitToContext(other, 10_000_000)).toBe(other);
	});
});
