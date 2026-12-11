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
	assert.match(loading.detail, /12s so far/);
	assert.match(down.detail, /0s so far/);
});

test('once the model answers, the title names the chat store, and a slow store says so after 15 seconds', () => {
	assert.equal(startStatus({ model: 'up', store: 'down', seconds: 3, storeStarting: true }).title, 'Starting the chat store');
	assert.equal(startStatus({ model: 'up', store: 'down', seconds: 3, storeStarting: false }).title, 'Waiting for the chat store');
	const slow = startStatus({ model: 'up', store: 'down', seconds: 20, logs: 'the logs folder' });

	assert.match(slow.detail, /20s so far/);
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
