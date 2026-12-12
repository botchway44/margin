// C-313: the smoke's "app is still intact after it ran" helpers, on a fake runtime folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('pycacheDirs finds every __pycache__ under the runtime and nothing in a clean one', async (c) => {
	const { pycacheDirs } = await import('../scripts/bundle-clean.mjs');
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-bc-'));

	c.after(() => fs.rmSync(root, { recursive: true, force: true }));
	fs.mkdirSync(path.join(root, 'python/lib/python3.12/json'), { recursive: true });
	assert.deepEqual(pycacheDirs(root), []);
	assert.deepEqual(pycacheDirs(path.join(root, 'missing')), []);
	fs.mkdirSync(path.join(root, 'python/lib/python3.12/__pycache__'));
	fs.mkdirSync(path.join(root, 'python/lib/python3.12/json/__pycache__'));
	assert.deepEqual(pycacheDirs(root).sort(), ['python/lib/python3.12/__pycache__', 'python/lib/python3.12/json/__pycache__']);
});

test('appVerifies is false for a folder that is not a signed app', async (c) => {
	const { appVerifies } = await import('../scripts/bundle-clean.mjs');
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-bc-'));

	c.after(() => fs.rmSync(root, { recursive: true, force: true }));
	assert.equal(appVerifies(root).ok, false);
});
