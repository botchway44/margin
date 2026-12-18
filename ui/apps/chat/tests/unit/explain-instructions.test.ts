import { EXPLAIN_LANGUAGE } from '#lib/explain/constants.ts';
import { EXPLAIN_INSTRUCTIONS } from '#lib/explain/instructions.ts';
import { SANDBOX_ATTR } from '#lib/explain/sandbox.ts';
import { joinNoteParts, promptNoteParts } from '#lib/utils/prompt-parts.ts';
import { describe, expect, it } from 'vitest';

describe('what the model is told about interactive pages', () => {
	it('is short and names the block, the helpers and the rules', () => {
		expect(EXPLAIN_INSTRUCTIONS.split('\n').length).toBeLessThanOrEqual(40);
		expect(EXPLAIN_INSTRUCTIONS).toContain('```explain-html');
		// the text is data in the agent core: the fence language it names must still be the one the page renders
		expect(EXPLAIN_INSTRUCTIONS).toContain(`\`\`\`${EXPLAIN_LANGUAGE}`);

		for (const word of ['slider(', 'chart(', 'stepper(', 'no internet', 'only when']) {
			expect(EXPLAIN_INSTRUCTIONS.toLowerCase()).toContain(word.toLowerCase());
		}
	});

	it('does not tell the model to use anything the box forbids', () => {
		expect(EXPLAIN_INSTRUCTIONS).not.toMatch(/https?:\/\//);
		expect(EXPLAIN_INSTRUCTIONS).not.toMatch(/<form|<iframe|fetch\(|localStorage/);
		expect(SANDBOX_ATTR).toBe('allow-scripts');
	});

	it('goes into the system message as its own part, after the principles and the same every time', () => {
		const base = { fallback: 'PRINCIPLES', folder: '', google: '', jobConnectors: '', learning: 'MEMORY', ownSystem: false, pinned: '' };
		const parts = promptNoteParts({ ...base, explain: EXPLAIN_INSTRUCTIONS });

		expect(parts.map((p) => p.key)).toEqual(['principles', 'explain', 'memory']);
		expect(joinNoteParts(parts)).toBe(joinNoteParts(promptNoteParts({ ...base, explain: EXPLAIN_INSTRUCTIONS })));
		expect(promptNoteParts(base).map((p) => p.key)).toEqual(['principles', 'memory']);
	});
});
