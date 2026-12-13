// The eval's offline parts: the 20 prompts are well formed, and the summary adds up. (Scoring pages in a browser is explain-eval.mjs.)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('there are 20 concept prompts with unique ids and real sentences', () => {
	const prompts = JSON.parse(fs.readFileSync(path.join(__dirname, 'explain-eval/prompts.json'), 'utf8'));

	assert.equal(prompts.length, 20);
	assert.equal(new Set(prompts.map((p) => p.id)).size, 20);

	for (const p of prompts) {
		assert.match(p.id, /^[a-z0-9-]+$/);
		assert.ok(p.prompt.length > 30 && p.prompt.endsWith('.'), p.id);
	}
});

test('the summary counts each check and the pages that pass all of them', async () => {
	const { summarize, CHECKS } = await import('./explain-eval/score.mjs');
	const ok = { renders: true, noErrors: true, hasControl: true, controlWorks: true, sizeOk: true };
	const s = summarize([{ id: 'a', ...ok }, { id: 'b', ...ok, controlWorks: false }, { id: 'c', ...ok, renders: false }]);

	assert.deepEqual(CHECKS, ['renders', 'noErrors', 'hasControl', 'controlWorks', 'sizeOk']);
	assert.equal(s.total, 3);
	assert.equal(s.counts.renders, 2);
	assert.equal(s.counts.controlWorks, 2);
	assert.deepEqual(s.passing, ['a']);
	assert.equal(Math.round(s.passRate * 100), 33);
	assert.equal(summarize([]).passRate, 0);
});
