// Test a page, repair it at most twice, then give up. Pure: the test and the model call come in as arguments.
// The model is sent the error text only, never the page.
import type { Verdict } from './judge.ts';

export const MAX_REPAIRS = 2;

export type SettleState = 'checking' | `repairing:${number}`;

export type Settled = { ok: true; repairs: number; source: string } | { error: string; ok: false; repairs: number; source: string };

export interface SettleArgs {
	/** Asks the model for a corrected page given the error text; null when it gave none. */
	ask: (errorText: string) => Promise<string | null>;
	onState?: (state: SettleState) => void;
	source: string;
	test: (source: string) => Promise<Verdict>;
}

async function safely<T>(run: () => Promise<T>, otherwise: T): Promise<T> {
	try {
		return await run();
	} catch {
		return otherwise;
	}
}

export async function settle(args: SettleArgs): Promise<Settled> {
	let page = args.source;
	let repairs = 0;

	for (;;) {
		args.onState?.('checking');

		const verdict = await safely<Verdict>(() => args.test(page), { error: 'The test could not run.', ok: false });

		if (verdict.ok) return { ok: true, repairs, source: page };

		if (repairs >= MAX_REPAIRS) return { error: verdict.error, ok: false, repairs, source: args.source };

		args.onState?.(`repairing:${repairs + 1}`);

		const next = await safely(() => args.ask(verdict.error), null);

		if (next === null || !next.trim()) return { error: verdict.error, ok: false, repairs, source: args.source };

		repairs += 1;
		page = next;
	}
}
