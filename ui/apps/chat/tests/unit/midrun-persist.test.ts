import { MidRunPersistence, type PersistDeps } from '#lib/services/midrun-persist.ts';
import { buildRecord } from '#lib/utils/midrun-record.ts';
import { describe, expect, it } from 'vitest';

interface Row {
	currNode: string | null;
	midRun?: object | null;
	branch: string[];
	/** the newest settled message (defaults to the last one on the branch) */
	last?: string;
}

function fake(rows: Record<string, Row>) {
	const writes: { id: string; value: object | undefined }[] = [];
	const deps: PersistDeps = {
		branch: async (id) => ({ ids: new Set(rows[id]?.branch ?? []), last: rows[id]?.last ?? rows[id]?.branch.at(-1) ?? null }),
		read: async (id) => (rows[id] ? { currNode: rows[id].currNode, midRun: rows[id].midRun } : undefined),
		write: async (id, value) => {
			writes.push({ id, value });
			rows[id].midRun = value;
		}
	};

	return { deps, rows, writes };
}
const comp = { prefixHash: 'h', replaced: 3, summary: 'done so far' };

describe('MidRunPersistence', () => {
	it('golden: an old chat with no state loads as nothing and nothing is written', async () => {
		const { deps, writes } = fake({ a: { branch: ['m1'], currNode: 'm1' } });

		expect(await new MidRunPersistence(deps).load('a')).toBeNull();
		expect(writes).toEqual([]);
	});

	it('keeps the newest SETTLED message, so a reply still to be written (replaced by "continue") does not make the state stale', async () => {
		const { deps, rows } = fake({ a: { branch: ['m1', 'm2', 'pending'], currNode: 'pending', last: 'm2' } });

		await new MidRunPersistence(deps).saveCompaction('a', comp);
		expect(rows.a.midRun).toMatchObject({ lastMessageId: 'm2' });

		rows.a.branch = ['m1', 'm2', 'newreply']; // "continue" branched a new reply from m2; `pending` is on another branch now
		rows.a.currNode = 'newreply';
		expect((await new MidRunPersistence(deps).load('a'))?.compaction).toEqual(comp);
	});

	it('saves the compaction with the chat\'s current message, and loads it back', async () => {
		const { deps, rows } = fake({ a: { branch: ['m1', 'm2'], currNode: 'm2' } });
		const p = new MidRunPersistence(deps);

		await p.saveCompaction('a', comp);

		expect(rows.a.midRun).toMatchObject({ compaction: comp, convId: 'a', lastMessageId: 'm2', v: 1 });
		expect((await new MidRunPersistence(deps).load('a'))?.compaction).toEqual(comp);
	});

	it('keeps the stubbed keys when the compaction is saved, and the compaction when stubs are saved', async () => {
		const { deps } = fake({ a: { branch: ['m2'], currNode: 'm2' } });
		const p = new MidRunPersistence(deps);

		await p.saveStubs('a', ['k1']);
		await p.saveCompaction('a', comp);
		await p.saveStubs('a', ['k1', 'k2']);

		const loaded = await new MidRunPersistence(deps).load('a');

		expect(loaded?.compaction).toEqual(comp);
		expect(loaded?.stubbed).toEqual(['k1', 'k2']);
	});

	it('does not write again when the stubs are the ones already saved', async () => {
		const { deps, writes } = fake({ a: { branch: ['m2'], currNode: 'm2' } });
		const p = new MidRunPersistence(deps);

		await p.saveStubs('a', ['k1']);
		await p.saveStubs('a', ['k1']);

		expect(writes).toHaveLength(1);
	});

	it('drops the state when its last message is no longer in the branch (stale), and clears it', async () => {
		const { deps, rows } = fake({ a: { branch: ['m1'], currNode: 'm1', midRun: buildRecord({ compaction: comp, convId: 'a', lastMessageId: 'gone', stubbed: ['k'] }) } });

		expect(await new MidRunPersistence(deps).load('a')).toBeNull();
		expect(rows.a.midRun).toBeUndefined();
	});

	it('never reuses the state of another chat that was copied into this record', async () => {
		const { deps } = fake({ b: { branch: ['m1'], currNode: 'm1', midRun: buildRecord({ compaction: comp, convId: 'a', lastMessageId: 'm1', stubbed: [] }) } });

		expect(await new MidRunPersistence(deps).load('b')).toBeNull();
	});

	it('ignores a corrupt state and never throws, even when the store fails', async () => {
		const { deps } = fake({ a: { branch: ['m1'], currNode: 'm1', midRun: { v: 1, convId: 'a', lastMessageId: 'm1', compaction: { summary: 7 } } } });
		const failing: PersistDeps = { ...deps, read: async () => { throw new Error('store down'); }, write: async () => { throw new Error('store down'); } };

		expect(await new MidRunPersistence(deps).load('a')).toBeNull();
		expect(await new MidRunPersistence(failing).load('a')).toBeNull();
		await expect(new MidRunPersistence(failing).saveCompaction('a', comp)).resolves.toBeUndefined();
	});

	it('clearing the compaction leaves the stubs; clearing both removes the field', async () => {
		const { deps, rows } = fake({ a: { branch: ['m2'], currNode: 'm2' } });
		const p = new MidRunPersistence(deps);

		await p.saveStubs('a', ['k1']);
		await p.saveCompaction('a', comp);
		await p.saveCompaction('a', null);
		expect(rows.a.midRun).toMatchObject({ stubbed: ['k1'] });
		expect((rows.a.midRun as { compaction?: object }).compaction).toBeUndefined();

		await p.saveStubs('a', []);
		expect(rows.a.midRun).toBeUndefined();
	});
});
