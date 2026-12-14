import { describe, expect, it } from 'vitest';
import { parseModelSwitch, REPLYING_WORDS, switchConfirmWords, switchNotice, switchProblem, TIGHT_WORDS, USE_IN_USE_WORDS, USE_UNCHECKED_WORDS } from '#lib/utils/model-switch.ts';

// C-333 S4: the page only reads what the store wrote (GET /api/models, field `switch`) and words the one question before a switch.
// The fixture has the shape of the store's real answer (store/src/chatstore/model_switch.py view()).
const rolledBack = {
	from: { id: 'qwen4', label: 'Qwen4 35B A3B' },
	keys: { from: { MODEL_FILE: 'a.gguf' }, to: { MODEL_FILE: 'b.gguf' } },
	reason: 'too-new',
	seen: false,
	sentence: 'Gemma 4 12B did not start, so Margin went back to Qwen4 35B A3B. It needs a newer llama.cpp than the one Margin has.',
	state: 'rolled-back',
	to: { id: 'medium', label: 'Gemma 4 12B' }
};
const answer = (over: object = {}) => ({ active: null, installed: [], replying: false, summary: null, switch: rolledBack, ...over });

describe('reading how the last change ended', () => {
	it('reads the sentence and the two names, and says nothing it was not told', () => {
		const data = parseModelSwitch(answer());

		expect(data?.switch).toEqual({ from: 'Qwen4 35B A3B', sentence: rolledBack.sentence, seen: false, state: 'rolled-back', to: 'Gemma 4 12B' });
		expect(JSON.stringify(data)).not.toContain('.gguf'); // the file names the store holds never reach a screen
	});

	it('is null for a store that has no switch field, and has no switch when none was made', () => {
		expect(parseModelSwitch({ installed: [] })).toBeNull();
		expect(parseModelSwitch(null)).toBeNull();
		expect(parseModelSwitch(answer({ switch: null }))).toEqual({ replying: false, switch: null });
		expect(parseModelSwitch(answer({ switch: { state: 'weird', from: { label: 'a' }, to: { label: 'b' }, sentence: 's', seen: false } }))?.switch).toBeNull();
	});

	it('knows a reply is being written', () => {
		expect(parseModelSwitch(answer({ replying: true }))?.replying).toBe(true);
	});
});

describe("Home's one line", () => {
	it('shows a rolled-back and a finished change once, never a pending one and never a closed one', () => {
		expect(switchNotice(parseModelSwitch(answer()))?.sentence).toBe(rolledBack.sentence);
		expect(switchNotice(parseModelSwitch(answer({ switch: { ...rolledBack, state: 'done', sentence: 'Margin is now using Gemma 4 12B.' } })))?.sentence).toBe('Margin is now using Gemma 4 12B.');
		expect(switchNotice(parseModelSwitch(answer({ switch: { ...rolledBack, state: 'pending' } })))).toBeNull();
		expect(switchNotice(parseModelSwitch(answer({ switch: { ...rolledBack, seen: true } })))).toBeNull();
		expect(switchNotice(null)).toBeNull();
	});
});

describe('the question before a switch', () => {
	const ask = { current: 'Qwen4 35B A3B', label: 'Gemma 4 12B', replying: false };

	it('says what will happen and that Margin goes back if it fails: one decision', () => {
		expect(switchConfirmWords(ask)).toBe('Margin will stop the chat model and load Gemma 4 12B. This takes a minute or more, and longer for a big model. If Gemma 4 12B does not start, Margin goes back to Qwen4 35B A3B.');
	});

	it('adds that a reply is being written, and the tight-fit warning, only when they are true', () => {
		expect(switchConfirmWords({ ...ask, replying: true })).toContain(REPLYING_WORDS);
		expect(switchConfirmWords({ ...ask, band: 'tight' })).toContain(TIGHT_WORDS);
		expect(switchConfirmWords({ ...ask, band: 'good' })).not.toContain('Tight');
		expect(switchConfirmWords(ask)).not.toContain(REPLYING_WORDS);
	});
});

describe("the app's answer", () => {
	it('is nothing to show when it worked, and the store or app sentence when it did not', () => {
		expect(switchProblem({ ok: true, switched: true })).toBeNull();
		expect(switchProblem({ error: 'A scheduled task is using the model. Try again when it finishes.', ok: false })).toBe('A scheduled task is using the model. Try again when it finishes.');
		expect(switchProblem({ ok: false })).toBe('Margin could not change the model. Nothing was lost.');
	});
});

describe('the reasons the button gives when it is off, and the words match the other screens', () => {
	it('are plain sentences', () => {
		expect(USE_IN_USE_WORDS).toBe('This is the model Margin is chatting with now.');
		expect(USE_UNCHECKED_WORDS).toMatch(/has not checked this model yet/);
	});

	it('use the same tight wording as Models and first run', () => {
		expect(TIGHT_WORDS).toBe('Tight: replies may be slow');
	});
});
