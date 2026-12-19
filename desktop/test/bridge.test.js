'use strict';
// The signed-in bridge's rules, with a fake browser and a fake store (no Electron): tabs belong to a run, at most 4,
// passwords are never typed, `end` closes them, and the pairing token goes with every call. Also: the approval
// fingerprint matches the store's (shared vectors in store/tests/vectors/fingerprint-grants.json).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSignedInBridge, MAX_TABS } = require('../schedule/bridge');
const { fingerprintOf } = require('../schedule/controller');

function fakeBrowser() {
	const calls = [];
	let next = 1;

	return {
		calls,
		run: async (action, args) => {
			calls.push({ action, args });
			if (action === 'open') return { ok: true, tab: next++, url: args.url, title: 'T' };
			if (action === 'type' && args.ref === 99) return { ok: false, error: 'a password field' };

			return { ok: true };
		}
	};
}

test('fingerprintOf matches the store for the shared vectors (grants, defaults, what is switched off)', () => {
	const read = (name) => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../store/tests/vectors/${name}`), 'utf8'));
	const vectors = read('fingerprint-grants.json');
	const connectors = read('connectors-describe.json');

	assert.ok(vectors.length >= 10);
	for (const { job, fingerprint } of vectors) assert.equal(fingerprintOf(job, connectors), fingerprint, JSON.stringify(job.access));
	assert.notEqual(fingerprintOf({ ...vectors[0].job, access: [...vectors[0].job.access, { connector: 'signed_in_browser' }] }, connectors), fingerprintOf(vectors[0].job, connectors));
	assert.throws(() => fingerprintOf({ ...vectors[0].job, access: [{ connector: 'ghost' }] }, connectors), /does not know/);
});

test('a run opens hidden tabs, acts only on its own, and at most four', async () => {
	const browser = fakeBrowser();
	const bridge = createSignedInBridge({ storeUrl: 'http://x', browser });
	const tabs = [];

	for (let i = 0; i < MAX_TABS; i++) tabs.push((await bridge.execute({ run: 'r1', action: 'open', url: `https://a.test/${i}` })).tab);
	assert.ok(browser.calls.every((c) => c.args.hidden === true));
	assert.equal((await bridge.execute({ run: 'r1', action: 'open', url: 'https://a.test/5' })).ok, false);
	assert.equal((await bridge.execute({ run: 'r2', action: 'snapshot', tab: tabs[0] })).ok, false); // another run's tab
	assert.equal((await bridge.execute({ run: 'r1', action: 'snapshot', tab: tabs[0] })).ok, true);
	assert.equal((await bridge.execute({ run: 'r1', action: 'close', tab: tabs[0] })).ok, true);
	assert.equal((await bridge.execute({ run: 'r1', action: 'open', url: 'https://a.test/6' })).ok, true); // room again
});

test('typing is always checked against password fields, and unknown actions are refused', async () => {
	const browser = fakeBrowser();
	const bridge = createSignedInBridge({ storeUrl: 'http://x', browser });
	const { tab } = await bridge.execute({ run: 'r', action: 'open', url: 'https://a.test' });

	await bridge.execute({ run: 'r', action: 'type', tab, ref: 1, text: 'hi' });
	assert.equal(browser.calls.at(-1).args.noPassword, true);
	assert.equal((await bridge.execute({ run: 'r', action: 'dock', tab })).ok, false);
	assert.equal((await bridge.execute({ run: 'r', action: 'nav', tab })).ok, false);
	assert.equal((await bridge.execute({ action: 'open', url: 'https://a.test' })).ok, false); // no run id
});

test('end closes every tab of the run', async () => {
	const browser = fakeBrowser();
	const bridge = createSignedInBridge({ storeUrl: 'http://x', browser });
	const a = await bridge.execute({ run: 'r', action: 'open', url: 'https://a.test' });
	const b = await bridge.execute({ run: 'r', action: 'open', url: 'https://b.test' });

	await bridge.execute({ run: 'r', action: 'end' });
	assert.deepEqual(browser.calls.filter((c) => c.action === 'close').map((c) => c.args.tab).sort(), [a.tab, b.tab].sort());
	assert.equal(bridge.runs.size, 0);
});

test('it pairs with its token, then asks for work and posts the answer with the same token', async () => {
	const browser = fakeBrowser();
	const seen = [];
	const queue = [{ id: 'q1', run: 'r', action: 'open', url: 'https://a.test' }];
	const fetchImpl = async (url, init) => {
		const route = new URL(url).pathname;

		seen.push({ route, token: init.headers['x-bridge-token'], body: init.body ? JSON.parse(init.body) : null });

		return { ok: true, status: 200, json: async () => (route === '/api/bridge/next' ? { request: queue.shift() ?? null } : { ok: true }) };
	};
	const bridge = createSignedInBridge({ storeUrl: 'http://store', browser, fetchImpl, waitSeconds: 0 });

	await bridge.pollOnce();
	await new Promise((r) => setTimeout(r, 20));
	assert.deepEqual(seen.map((s) => s.route), ['/api/bridge/hello', '/api/bridge/next', '/api/bridge/result']);
	assert.ok(seen.every((s) => s.token === bridge.token()));
	assert.equal(seen[0].body.token, bridge.token());
	assert.equal(seen[2].body.id, 'q1');
	assert.equal(seen[2].body.reply.ok, true);
	assert.ok(bridge.token().length >= 32);
});
