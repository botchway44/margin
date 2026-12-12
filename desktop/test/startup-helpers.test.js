'use strict';
// C-90 step 6, plan section 7: before the app starts the model and the store it runs each bundled program once. macOS can block an unsigned,
// quarantined program (the kernel kills it, or refuses to run it). Then: remove the quarantine flag from the bundled runtime folder only,
// run them again, and if they are still blocked show the page that says what to do.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkHelpers, isBlocked, QUARANTINE_ARGS } = require('../startup');

const RT = '/App/Resources/margin/runtime';
const present = () => true;
const okRun = async () => ({ code: 0, signal: null });
const killed = { code: null, signal: 'SIGKILL' };

test('a run that macOS killed or refused is blocked; a crash, a bad exit or a timeout is not', () => {
	assert.equal(isBlocked({ code: null, signal: 'SIGKILL' }), true);
	assert.equal(isBlocked({ error: { code: 'EPERM' } }), true);
	assert.equal(isBlocked({ error: { code: 'EACCES' } }), true);
	assert.equal(isBlocked({ code: 0, signal: null }), false);
	assert.equal(isBlocked({ code: 1, signal: null }), false, 'a program that ran and failed ran');
	assert.equal(isBlocked({ code: null, signal: 'SIGABRT' }), false);
	assert.equal(isBlocked({ timedOut: true, signal: 'SIGTERM' }), false, 'slow is not blocked');
	assert.equal(isBlocked({ error: { code: 'ENOENT' } }), false, 'a missing file is a different problem');
});

test('nothing to check: not macOS, no runtime folder, or a build without the programs', async () => {
	const never = async () => { throw new Error('must not run anything'); };

	assert.deepEqual(await checkHelpers({ runtime: RT, platform: 'linux', run: never, exists: present, removeQuarantine: never }), { ok: true, checked: [] });
	assert.deepEqual(await checkHelpers({ runtime: null, platform: 'darwin', run: never, exists: present, removeQuarantine: never }), { ok: true, checked: [] });
	assert.deepEqual(await checkHelpers({ runtime: RT, platform: 'darwin', run: never, exists: () => false, removeQuarantine: never }), { ok: true, checked: [] });
});

test('both programs run: fine, and the quarantine flag is never touched', async () => {
	const ran = [];
	const r = await checkHelpers({ runtime: RT, platform: 'darwin', exists: present, run: async (file, args) => { ran.push([file, args]); return { code: 0, signal: null }; }, removeQuarantine: async () => { throw new Error('nothing was blocked'); } });

	assert.deepEqual(r, { ok: true, checked: ['python', 'llama-server'] });
	assert.deepEqual(ran.map((x) => x[0]), [`${RT}/python/bin/python3`, `${RT}/llama/llama-server`]);
	assert.deepEqual(ran[0][1], ['-I', '-B', '-c', 'pass']);
	assert.deepEqual(ran[1][1], ['--version']);
});

test('a blocked program: the quarantine flag is removed from the runtime folder ONLY, the program is run again, and passing means no page', async () => {
	let fixed = false;
	const removed = [];
	const run = async (file) => (file.endsWith('llama-server') && !fixed ? killed : { code: 0, signal: null });
	const r = await checkHelpers({ runtime: RT, platform: 'darwin', exists: present, run, removeQuarantine: async (dir) => { removed.push(dir); fixed = true; return true; } });

	assert.deepEqual(removed, [RT], 'only the runtime folder, once');
	assert.deepEqual(r, { ok: true, checked: ['python', 'llama-server'], fixed: true });
});

test('still blocked after the fix: the answer names which program, so the page can say what to do', async () => {
	const r = await checkHelpers({ runtime: RT, platform: 'darwin', exists: present, run: async (file) => (file.endsWith('python3') ? killed : { code: 0, signal: null }), removeQuarantine: async () => true });

	assert.deepEqual(r, { ok: false, helper: 'python', fixed: false });
	const both = await checkHelpers({ runtime: RT, platform: 'darwin', exists: present, run: async () => killed, removeQuarantine: async () => false });

	assert.equal(both.ok, false);
	assert.equal(both.helper, 'python', 'the first one in the order the app needs them');
});

test('the flag is removed with xattr -dr on that folder, as plain arguments (never a shell string)', () => {
	assert.deepEqual(QUARANTINE_ARGS(RT), ['-dr', 'com.apple.quarantine', RT]);
});

test('"Open Privacy & Security" opens System Settings at a fixed address; the page cannot choose it', () => {
	const { PRIVACY_SETTINGS_URL } = require('../startup');

	assert.match(PRIVACY_SETTINGS_URL, /^x-apple\.systempreferences:com\.apple\.preference\.security/);
});

test('the blocked page is plain words: no brew, uv, Terminal, .gguf or llama, and both buttons are links the app handles', () => {
	const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'starting.html'), 'utf8');
	const text = html.replace(/<[^>]+>/g, ' ');

	assert.doesNotMatch(text, /brew|\buv\b|Terminal|\.gguf|llama/i);
	assert.match(html, /href="margin:\/\/privacy"/);
	assert.match(html, /href="margin:\/\/retry"/);
	assert.match(html, /Content-Security-Policy/);
});
