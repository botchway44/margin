const test = require('node:test');
const assert = require('node:assert/strict');
const { argvFolderAllowed, argvFolderQuestion, trustedByTest } = require('../argv-folder');

test('the app asks, in a dev run too, and only a yes opens the folder', async () => {
	assert.equal(await argvFolderAllowed('/p', { ask: async () => true }), true);
	assert.equal(await argvFolderAllowed('/p', { ask: async () => false }), false);
});

test('a test run may say yes in advance, and a packaged app never takes that from its environment', async () => {
	let asked = 0;

	assert.equal(await argvFolderAllowed('/p', { trusted: true, ask: async () => (asked++, false) }), true);
	assert.equal(asked, 0);
	assert.equal(trustedByTest({ packaged: false, env: { MARGIN_TEST_ARGV_FOLDER_OK: '1' } }), true);
	assert.equal(trustedByTest({ packaged: true, env: { MARGIN_TEST_ARGV_FOLDER_OK: '1' } }), false, 'open --env cannot say yes for a packaged app');
	assert.equal(trustedByTest({ packaged: false, env: {} }), false);
	assert.equal(trustedByTest({ packaged: false, env: { MARGIN_TEST_ARGV_FOLDER_OK: 'yes' } }), false);
});

test('anything but a clear yes is a no', async () => {
	for (const answer of [undefined, null, 1, 'true', {}]) {
		assert.equal(await argvFolderAllowed('/p', { ask: async () => answer }), false);
	}

	assert.equal(await argvFolderAllowed('/p', { ask: async () => { throw new Error('no window'); } }), false);
});

test('the question names the folder and makes "Don\'t open" the default and the cancel', () => {
	const q = argvFolderQuestion('/Users/me/proj');

	assert.match(q.message, /\/Users\/me\/proj/);
	assert.deepEqual(q.buttons, ["Don't open", 'Open it']);
	assert.equal(q.defaultId, 0);
	assert.equal(q.cancelId, 0);
});
