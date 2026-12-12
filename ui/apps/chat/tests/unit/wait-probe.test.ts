import { createWaitProbe, type WaitReport } from '#lib/utils/wait-probe.ts';
import { describe, expect, it } from 'vitest';

function setup(kind: 'send' | 'tool-step' = 'send') {
	let at = 1000;
	const reports: WaitReport[] = [];
	const probe = createWaitProbe(kind, () => at, (r) => reports.push(r));

	return { advance: (ms: number) => (at += ms), probe, reports };
}

describe('createWaitProbe', () => {
	it('times the first thinking token, the first visible word and the whole request, and reports numbers only', () => {
		const { advance, probe, reports } = setup();

		advance(300);
		probe.reasoning();
		advance(200);
		probe.reasoning();
		advance(2500);
		probe.word();
		advance(100);
		probe.word();
		advance(900);
		probe.done({ predicted_n: 42, prompt_n: 117 });

		expect(reports).toEqual([{ firstWordMs: 3000, kind: 'send', newTokens: 117, reasoningMs: 300, totalMs: 4000, written: 42 }]);
	});

	it('leaves out the thinking time when the model did not think first, and counts the first word only once', () => {
		const { advance, probe, reports } = setup('tool-step');

		advance(800);
		probe.word();
		advance(500);
		probe.done({ predicted_n: 5, prompt_n: 9 });

		expect(reports).toEqual([{ firstWordMs: 800, kind: 'tool-step', newTokens: 9, totalMs: 1300, written: 5 }]);
		expect('reasoningMs' in reports[0]).toBe(false);
	});

	it('reports nothing when no word was ever shown (a tool call only, or stopped), and nothing twice', () => {
		const first = setup();

		first.advance(100);
		first.probe.done({});
		expect(first.reports).toEqual([]);

		const twice = setup();

		twice.probe.word();
		twice.probe.done(undefined);
		twice.probe.done(undefined);
		expect(twice.reports).toEqual([{ firstWordMs: 0, kind: 'send', newTokens: 0, totalMs: 0, written: 0 }]);
	});
});
