// Request goldens (C-436 S0, the agent-core-cli plan (not in this repo)): what the page sends the model, for seven scripted chats, pinned byte for byte.
// Each scenario drives the real request code (normalizeMessagesForApi, requestFor, sendMessage, and the agentic flow for chats with tools) against a
// fake store and a scripted model, and compares what came out with the golden in request-golden/golden/. A golden is never rewritten by a normal run:
// a mismatch fails and names the first differing path. To change one on purpose: `npm run goldens:record`, read the diff, commit it with the change.
import {
	compareGolden,
	RECORDING,
	renderGolden,
	strayGoldens,
	writeGolden
} from './request-golden/golden';
import { recordScenario } from './request-golden/record';
import { SCENARIOS } from './request-golden/scenarios';
import { describe, expect, it } from 'vitest';

describe('request goldens', () => {
	for (const scenario of SCENARIOS) {
		it(`${scenario.name}: ${scenario.title}`, async () => {
			const recorded = await recordScenario(scenario);

			// every URL the code asked must be one the fake store knows (a new unknown call is a change worth seeing)
			expect(recorded.unanswered).toEqual([]);
			expect(recorded.requests.length).toBeGreaterThan(0);

			const text = renderGolden(scenario, recorded);

			if (RECORDING) {
				writeGolden(scenario.name, text);

				return;
			}

			expect(compareGolden(scenario.name, text)).toBeNull();
		}, 60_000);
	}

	it('has no golden file left over from a scenario that was removed', () => {
		expect(strayGoldens(SCENARIOS)).toEqual([]);
	});

	it('refuses to write a golden outside a record run', () => {
		if (RECORDING) return;

		expect(() => writeGolden('x', '{}')).toThrow(/goldens:record/);
	});
});
