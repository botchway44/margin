/**
 * Reads and writes a chat's `midRun` record (utils/midrun-record.ts) on its conversation row. Every method is safe to call at any time:
 * a failing store, a corrupt record or a stale one never throws and never blocks a run (the run simply summarizes again).
 */
import { buildRecord, type CompactionRecord, type MidRunRecord, parseRecord, recordFor } from '#lib/utils/midrun-record.ts';

export interface PersistDeps {
	/** The chat's row: its current message and the stored `midRun` (any shape: it is checked here). Undefined when the chat is gone. */
	read: (convId: string) => Promise<{ currNode: string | null; midRun?: object | null } | undefined>;
	/**
	 * The chat's active branch up to `currNode`: the ids on it, and the newest SETTLED message (not an empty assistant reply that is still to be written:
	 * a "continue" after a reload starts a new reply beside that one, so an id kept on it would look stale).
	 */
	branch: (convId: string, currNode: string) => Promise<{ ids: ReadonlySet<string>; last: string | null }>;
	/** Sets the row's `midRun`; undefined removes the field. */
	write: (convId: string, value: MidRunRecord | undefined) => Promise<void>;
}

export class MidRunPersistence {
	private lastStubbed = new Map<string, string>();
	// writes of one chat go one after another, each re-reading the row, so a compaction and a stub save cannot overwrite each other
	private queues = new Map<string, Promise<void>>();

	constructor(private deps: PersistDeps) {}

	/** The chat's saved state when it is valid for its branch now; null otherwise (a stale or foreign one is cleared). */
	async load(convId: string): Promise<MidRunRecord | null> {
		try {
			const row = await this.deps.read(convId);

			if (!row || row.midRun == null) return null;

			const parsed = parseRecord(row.midRun);
			const branch = row.currNode ? await this.deps.branch(convId, row.currNode) : { ids: new Set<string>(), last: null };
			const valid = recordFor(parsed, convId, branch.ids);

			if (!valid) {
				await this.deps.write(convId, undefined).catch(() => undefined);
				this.lastStubbed.delete(convId);

				return null;
			}

			this.lastStubbed.set(convId, JSON.stringify(valid.stubbed));

			return valid;
		} catch {
			return null;
		}
	}

	/** Saves the mid-run summary (null: the run is over, forget it). The stubbed keys already saved stay. */
	saveCompaction(convId: string, compaction: CompactionRecord | null): Promise<void> {
		return this.save(convId, { compaction });
	}

	/** Saves the keys of the tool results stubbed so far in this chat's requests. Does nothing when they are the ones already saved. */
	saveStubs(convId: string, stubbed: readonly string[]): Promise<void> {
		if (this.lastStubbed.get(convId) === JSON.stringify(stubbed.slice(-400))) return Promise.resolve();

		return this.save(convId, { stubbed });
	}

	private save(convId: string, patch: { compaction?: CompactionRecord | null; stubbed?: readonly string[] }): Promise<void> {
		const next = (this.queues.get(convId) ?? Promise.resolve()).then(() => this.write(convId, patch));

		this.queues.set(convId, next);

		return next;
	}

	private async write(convId: string, patch: { compaction?: CompactionRecord | null; stubbed?: readonly string[] }): Promise<void> {
		try {
			const row = await this.deps.read(convId);

			if (!row?.currNode) return;

			const branch = await this.deps.branch(convId, row.currNode);

			if (!branch.last) return;

			const existing = recordFor(parseRecord(row.midRun), convId, branch.ids);
			const compaction = patch.compaction !== undefined ? patch.compaction : existing?.compaction;
			const stubbed = patch.stubbed ?? existing?.stubbed ?? [];
			const record = buildRecord({ compaction, convId, lastMessageId: branch.last, stubbed });

			if (!record.compaction && record.stubbed.length === 0) {
				if (row.midRun != null) await this.deps.write(convId, undefined);

				this.lastStubbed.set(convId, '[]');

				return;
			}

			await this.deps.write(convId, record);
			this.lastStubbed.set(convId, JSON.stringify(record.stubbed));
		} catch {
			/* the state is an optimization: a failed save costs one more summary after a reload */
		}
	}
}
