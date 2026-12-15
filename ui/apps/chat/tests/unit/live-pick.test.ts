import { LivePick, type LivePickHost } from '#lib/utils/ask/live-pick.svelte.ts';
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/ask.service.ts', () => ({ currentAskKey: () => 'chat-1' }));

function host(answers: Record<string, Record<string, unknown>> = {}) {
	const calls: string[] = [];
	const h: LivePickHost = {
		call: async (action) => {
			calls.push(action);

			if (action === 'pickNext') await new Promise((r) => setTimeout(r, 5));

			return answers[action] ?? (action === 'pickNext' ? { type: 'idle' } : { ok: true });
		},
		clear: () => {},
		ended: () => {},
		lock: () => {},
		place: () => {},
		say: () => {}
	};

	return { calls, h };
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('LivePick', () => {
	it('pressing Select twice while pick mode is starting runs ONE layer and ONE loop', async () => {
		const { calls, h } = host();
		const pick = new LivePick(h);
		const both = await Promise.all([pick.start(), pick.start()]);

		expect(both).toEqual([true, false]);
		expect(calls.filter((c) => c === 'pickStart')).toHaveLength(1);
		await pick.dispose();
	});

	it('starting again while picking changes nothing', async () => {
		const { calls, h } = host();
		const pick = new LivePick(h);

		await pick.start();
		expect(await pick.start()).toBe(true);
		expect(calls.filter((c) => c === 'pickStart')).toHaveLength(1);
		await pick.dispose();
	});

	it('closing the panel stops the loop: the layer comes off once and pickNext is never asked again', async () => {
		const { calls, h } = host();
		const pick = new LivePick(h);

		await pick.start();
		await tick(30);
		await pick.dispose();

		const after = calls.filter((c) => c === 'pickNext').length;

		await tick(60);
		expect(calls.filter((c) => c === 'pickNext').length).toBe(after);
		expect(calls.filter((c) => c === 'pickStop')).toHaveLength(1);
		expect(pick.picking).toBe(false);
	});

	it('a panel closed while the layer was still going on takes the layer off and starts no loop', async () => {
		const { calls, h } = host();
		const pick = new LivePick(h);
		const started = pick.start();

		await pick.dispose();
		expect(await started).toBe(false);
		await tick(30);
		expect(calls.filter((c) => c === 'pickNext')).toHaveLength(0);
		expect(calls).toContain('pickStop');
		expect(await pick.start()).toBe(false);
	});
});
