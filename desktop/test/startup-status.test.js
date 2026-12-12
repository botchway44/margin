'use strict';
// C-90 step 6: what the "starting" page says while the model and the chat store come up (replaces the old loading page's four titles).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startStatus } = require('../startup');

test('a returning person sees "Starting the model" first, with real seconds, whether llama-server is not listening yet or answers 503', () => {
	const down = startStatus({ model: 'down', store: 'down', seconds: 0 });
	const loading = startStatus({ model: 'alive', store: 'down', seconds: 12 });

	assert.equal(down.title, 'Starting the model');
	assert.equal(loading.title, 'Starting the model');
	assert.match(loading.detail, /Loading it into memory\. This can take a minute\./);
	assert.match(loading.detail, /12 seconds so far\./);
	assert.match(down.detail, /0 seconds so far\./);
	assert.match(startStatus({ model: 'alive', seconds: 1 }).detail, /1 second so far\./);
});

test('once the model answers, the title names the chat store, and a slow store says so after 15 seconds', () => {
	assert.equal(startStatus({ model: 'up', store: 'down', seconds: 3, storeStarting: true }).title, 'Starting the chat store');
	assert.equal(startStatus({ model: 'up', store: 'down', seconds: 3, storeStarting: false }).title, 'Waiting for the chat store');
	const slow = startStatus({ model: 'up', store: 'down', seconds: 20, logs: 'the logs folder' });

	assert.match(slow.detail, /20 seconds so far/);
	assert.match(slow.detail, /taking longer than usual/);
	assert.match(slow.detail, /the logs folder/);
	assert.doesNotMatch(startStatus({ model: 'up', store: 'down', seconds: 5 }).detail, /longer than usual/);
});

test('the words follow the first-run rules: no brew, uv, Terminal, .gguf or llama.cpp', () => {
	for (const model of ['down', 'alive', 'up']) for (const storeStarting of [true, false]) {
		const { title, detail } = startStatus({ model, store: 'down', seconds: 99, storeStarting, logs: 'x' });

		assert.doesNotMatch(`${title} ${detail}`, /brew|\buv\b|Terminal|\.gguf|llama\.cpp|llama-server/i);
	}
});

test('the starting page says the same words as the first-run "starting" view (copy.js): same title, same first line, plural seconds', () => {
	const copy = require('../firstrun/copy');
	const view = copy.view({ screen: 'starting', data: { waitedSeconds: 7 }, actions: [] });
	const mine = startStatus({ model: 'alive', seconds: 7 });

	assert.equal(mine.title, view.title);
	assert.equal(mine.detail, `${view.lines.map((l) => l.text ?? l).join(' ')}`);
});

const { lastLine, failureText } = require('../startup');

test('lastLine: the last meaningful line of the log, trimmed and capped', () => {
	assert.equal(lastLine('a\n\nllama-server not found. Install it.\n\n'), 'llama-server not found. Install it.');
	assert.equal(lastLine('uv not found.\n2026-12-11T10:00:00.123Z run.sh exited with 1\n'), 'uv not found.', 'the app\'s own timestamped lines are skipped');
	assert.equal(lastLine(''), '');
	assert.ok(lastLine('x'.repeat(500)).length <= 200);
});

test('failureText: the model server stopped, what it said, where the log is; the 15-minute wait has its own words', () => {
	const stopped = failureText({ kind: 'exited', code: 3, last: 'uv not found. Install it.', log: '/logs/desktop.log' });

	assert.equal(stopped.title, 'The model server stopped');
	assert.match(stopped.detail, /uv not found\. Install it\./);
	assert.match(stopped.detail, /\/logs\/desktop\.log/);
	assert.equal(failureText({ kind: 'exited', code: 1, last: '', log: '/l' }).detail.includes('undefined'), false);
	assert.equal(failureText({ kind: 'timeout', seconds: 900, log: '/l' }).title, 'The model did not start');
	assert.equal(failureText({ kind: 'cannot-start', message: 'run.sh not found at /x', log: '/l' }).title, 'Could not start');
});

test('failureText: run.sh\'s last line ends with a full stop before "It ended with code" (added only when missing)', () => {
	assert.match(failureText({ kind: 'exited', code: 3, last: 'boom from run.sh', log: '/l' }).detail, /^It said: boom from run\.sh\. It ended with code 3\./);
	assert.match(failureText({ kind: 'exited', code: 1, last: 'uv not found. Install it.', log: '/l' }).detail, /^It said: uv not found\. Install it\. It ended with code 1\./);
	assert.match(failureText({ kind: 'exited', code: 1, last: 'really?', log: '/l' }).detail, /really\? It ended/);
});
