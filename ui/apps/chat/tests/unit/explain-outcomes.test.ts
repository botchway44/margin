import { forgetOutcome, outcomeFor, pageKey } from '../../src/lib/explain/outcomes.ts';
import { REPORTER_JS } from '../../src/lib/explain/page-runtime.ts';
import type { Settled } from '../../src/lib/explain/settle.ts';
import { describe, expect, it } from 'vitest';

const ok = (source: string): Promise<Settled> => Promise.resolve({ ok: true, repairs: 0, source });

describe('pageKey', () => {
	it('is stable and differs for different pages', () => {
		expect(pageKey('<p>a</p>')).toBe(pageKey('<p>a</p>'));
		expect(pageKey('<p>a</p>')).not.toBe(pageKey('<p>b</p>'));
	});

	it('is short even for a 40 000 character page', () => {
		expect(pageKey('x'.repeat(40000)).length).toBeLessThan(24);
	});
});

describe('outcomeFor', () => {
	it('runs once per page and again after forgetOutcome', async () => {
		let runs = 0;

		const start = () => { runs++;

 return ok('a'); };

		await outcomeFor('k1', start);
		await outcomeFor('k1', start);
		expect(runs).toBe(1);
		forgetOutcome('k1');
		await outcomeFor('k1', start);
		expect(runs).toBe(2);
	});

	it('keeps at most 200 and drops the oldest', async () => {
		let runs = 0;

		const start = () => { runs++;

 return ok('a'); };

		for (let i = 0; i < 201; i++) await outcomeFor(`cap-${i}`, start);
		expect(runs).toBe(201);
		await outcomeFor('cap-200', start);
		expect(runs).toBe(201);
		await outcomeFor('cap-0', start);
		expect(runs).toBe(202);
	});
});

describe('page runtime', () => {
	it('removes the WebRTC classes before any page script runs', () => {
		for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) {
			expect(REPORTER_JS).toContain(`"${name}"`);
		}
		expect(REPORTER_JS.indexOf('RTCPeerConnection')).toBeLessThan(REPORTER_JS.indexOf('postMessage'));
	});
});
