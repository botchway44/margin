const test = require('node:test');
const assert = require('node:assert/strict');
const { argvFolderAllowed, argvFolderQuestion } = require('../argv-folder');

test('a dev run takes the folder without asking', async () => {
	let asked = 0;
	const ok = await argvFolderAllowed('/p', { packaged: false, ask: async () => (asked++, false) });

	assert.equal(ok, true);
	assert.equal(asked, 0);
});

test('a packaged app asks, and only a yes opens the folder', async () => {
	assert.equal(await argvFolderAllowed('/p', { packaged: true, ask: async () => true }), true);
	assert.equal(await argvFolderAllowed('/p', { packaged: true, ask: async () => false }), false);
});

test('anything but a clear yes is a no', async () => {
	for (const answer of [undefined, null, 1, 'true', {}]) {
		assert.equal(await argvFolderAllowed('/p', { packaged: true, ask: async () => answer }), false);
	}

	assert.equal(await argvFolderAllowed('/p', { packaged: true, ask: async () => { throw new Error('no window'); } }), false);
});

test('the question names the folder and makes "Don\'t open" the default and the cancel', () => {
	const q = argvFolderQuestion('/Users/me/proj');

	assert.match(q.message, /\/Users\/me\/proj/);
	assert.deepEqual(q.buttons, ["Don't open", 'Open it']);
	assert.equal(q.defaultId, 0);
	assert.equal(q.cancelId, 0);
});
