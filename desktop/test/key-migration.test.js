'use strict';
// C-70: the approval key after the app's name changed. Pure logic, plus the controller against a fake store. No real dialog, key store or store.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { migrateKey, oldKeyDirs, keyDecision, keyChangedDialog, KEY_FILE } = require('../schedule/key-migration');
const { createScheduleController } = require('../schedule/controller');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'keymig-'));
// a stand-in for safeStorage: it "encrypts" with a label, so a file made under another label cannot be read (like another app name's Keychain item)
const storage = (label) => ({
	isEncryptionAvailable: () => true,
	encryptString: (text) => Buffer.from(`${label}:${text}`),
	decryptString: (buf) => {
		const s = buf.toString();

		if (!s.startsWith(`${label}:`)) throw new Error('could not decrypt (another key store)');

		return s.slice(label.length + 1);
	}
});
const makeKeyFile = (dir, label) => {
	const pair = crypto.generateKeyPairSync('ed25519');
	const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });

	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, KEY_FILE), storage(label).encryptString(pem));

	return { pem, publicHex: crypto.createPublicKey(pair.privateKey).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex') };
};

test('the old places the app kept its key are named from the app-data folder', () => {
	assert.deepEqual(oldKeyDirs('/Users/x/Library/Application Support'), ['/Users/x/Library/Application Support/llama-chat-desktop', '/Users/x/Library/Application Support/Llama Chat']);
});

test('a key in the old folder is copied, checked, and the old file is left where it was', () => {
	const root = tmp();
	const old = path.join(root, 'llama-chat-desktop');
	const next = path.join(root, 'Margin');
	const made = makeKeyFile(old, 'same');
	const before = fs.readFileSync(path.join(old, KEY_FILE));
	const r = migrateKey({ keyDir: next, oldDirs: [old, path.join(root, 'Llama Chat')], safeStorage: storage('same') });

	assert.equal(r.status, 'migrated');
	assert.equal(r.from, old);
	assert.deepEqual(fs.readFileSync(path.join(old, KEY_FILE)), before, 'the old file is untouched');
	assert.equal(storage('same').decryptString(fs.readFileSync(path.join(next, KEY_FILE))), made.pem);
	assert.equal(fs.statSync(path.join(next, KEY_FILE)).mode & 0o777, 0o600);
});

test('a key the new app cannot read is not copied (another name has another key store), and nothing is lost', () => {
	const root = tmp();
	const old = path.join(root, 'llama-chat-desktop');
	const next = path.join(root, 'Margin');

	makeKeyFile(old, 'old-name');

	const before = fs.readFileSync(path.join(old, KEY_FILE));
	const r = migrateKey({ keyDir: next, oldDirs: [old], safeStorage: storage('new-name') });

	assert.equal(r.status, 'unreadable');
	assert.ok(!fs.existsSync(path.join(next, KEY_FILE)), 'no half-copied file is left');
	assert.deepEqual(fs.readFileSync(path.join(old, KEY_FILE)), before);
});

test('a corrupt old file is skipped, and a later old folder is tried', () => {
	const root = tmp();
	const bad = path.join(root, 'llama-chat-desktop');
	const good = path.join(root, 'Llama Chat');
	const next = path.join(root, 'Margin');

	fs.mkdirSync(bad);
	fs.writeFileSync(path.join(bad, KEY_FILE), 'same:not a key');
	makeKeyFile(good, 'same');

	const r = migrateKey({ keyDir: next, oldDirs: [bad, good], safeStorage: storage('same') });

	assert.equal(r.status, 'migrated');
	assert.equal(r.from, good);
});

test('a key the app already has is never replaced by an old one', () => {
	const root = tmp();
	const next = path.join(root, 'Margin');

	makeKeyFile(next, 'same');
	makeKeyFile(path.join(root, 'llama-chat-desktop'), 'same');

	const before = fs.readFileSync(path.join(next, KEY_FILE));

	assert.equal(migrateKey({ keyDir: next, oldDirs: [path.join(root, 'llama-chat-desktop')], safeStorage: storage('same') }).status, 'present');
	assert.deepEqual(fs.readFileSync(path.join(next, KEY_FILE)), before);
});

test('no old key anywhere: nothing happens', () => {
	const root = tmp();

	assert.equal(migrateKey({ keyDir: path.join(root, 'Margin'), oldDirs: [path.join(root, 'a'), path.join(root, 'b')], safeStorage: storage('same') }).status, 'none');
	assert.ok(!fs.existsSync(path.join(root, 'Margin')));
});

test('what to do with the store key: register when empty, carry on when equal, ASK when different', () => {
	assert.equal(keyDecision(null, 'aa'), 'register');
	assert.equal(keyDecision('aa', 'aa'), 'match');
	assert.equal(keyDecision('bb', 'aa'), 'mismatch');
});

test('the dialog is the owner\'s one plain question, with Cancel as the default', () => {
	const d = keyChangedDialog();

	assert.match(`${d.message} ${d.detail}`, /This computer's approval key changed\. Existing approvals will stop counting until you approve each task again\. Replace the key\?/);
	assert.deepEqual(d.buttons, ['Replace and re-approve', 'Cancel']);
	assert.equal(d.defaultId, 1);
	assert.equal(d.cancelId, 1);
});

// ---- the controller against a fake store ----

const JOB = { id: 'j1', name: 'Morning digest', prompt: 'Look at my mail.', schedule: '0 9 * * *', report: 'always', access: [] };

function world({ storeKey, replaceError = null }) {
	const calls = { posts: [], keyDialogs: 0, jobDialogs: 0, bodies: {} };
	const state = { storeKey };
	const fetchImpl = async (url, init = {}) => {
		const route = url.replace('http://store', '');
		const ok = (data) => ({ ok: true, json: async () => data });
		const body = init.body ? JSON.parse(init.body) : null;

		if (init.method === 'POST') { calls.posts.push(route); calls.bodies[route] = body; }
		if (route === '/api/schedule/approver' && init.method !== 'POST') return ok({ public: state.storeKey });
		if (route === '/api/schedule/approver' && init.method === 'POST') { state.storeKey = body.public; return ok({ public: body.public }); }
		if (route === '/api/schedule/approver/challenge') return ok({ nonce: 'ab'.repeat(16) });
		if (route === '/api/schedule/approver/replace') {
			if (replaceError) return { ok: false, status: 400, json: async () => ({ error: replaceError }) };

			state.storeKey = body.public;

			return ok({ public: body.public });
		}
		if (route === '/api/schedule') return ok({ jobs: [JOB] });
		if (route === '/api/connectors') return ok({ connectors: [] });
		if (route === '/api/schedule/approve') return ok({ job: { ...JOB, approved: true } });

		return ok({});
	};
	const dir = tmp();
	const c = createScheduleController({ keyDir: dir, oldKeyDirs: [], storeUrl: 'http://store', parent: () => null, electron: { safeStorage: storage('same'), Notification: class {}, dialog: {}, app: {} }, fetchImpl });

	c.setConfirm(async () => { calls.jobDialogs++; return 'approve'; });

	return { c, calls, state, dir };
}

test('a different key in the store is NOT replaced by itself: starting up only looks', async () => {
	const { c, calls } = world({ storeKey: 'f'.repeat(64) });

	await c.register();

	assert.equal(c.state.mismatch, true);
	assert.deepEqual(calls.posts, []);
});

test('Cancel in the key dialog: nothing is posted, the old approvals stay as they are, the message is plain', async () => {
	const { c, calls, state } = world({ storeKey: 'f'.repeat(64) });

	c.setConfirmKey(async () => { calls.keyDialogs++; return 'cancel'; });

	const r = await c.approve('j1');

	assert.equal(r.ok, false);
	assert.equal(r.cancelled, true);
	assert.equal(r.keyChanged, true);
	assert.equal(calls.keyDialogs, 1);
	assert.equal(calls.jobDialogs, 0);
	assert.deepEqual(calls.posts, []);
	assert.equal(state.storeKey, 'f'.repeat(64));
	assert.match(r.error, /approval key changed/i);
	assert.ok(!/approver\.json|Delete ~|\/api\//.test(r.error), 'no file path or route in what the person reads');
});

test('Replace: a nonce is asked for, signed with the new key, sent; then the task is approved right away', async () => {
	const { c, calls, state } = world({ storeKey: 'f'.repeat(64) });

	c.setConfirmKey(async () => { calls.keyDialogs++; return 'replace'; });

	const r = await c.approve('j1');

	assert.equal(r.ok, true);
	assert.equal(calls.keyDialogs, 1);
	assert.deepEqual(calls.posts, ['/api/schedule/approver/challenge', '/api/schedule/approver/replace', '/api/schedule/approve']);

	const body = calls.bodies['/api/schedule/approver/replace'];
	const nonce = 'ab'.repeat(16);

	assert.equal(body.nonce, nonce);
	assert.equal(state.storeKey, body.public);
	assert.notEqual(body.public, 'f'.repeat(64));

	const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(body.public, 'hex')]);
	const pub = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });

	assert.equal(crypto.verify(null, Buffer.from(`llama-ui-lab replace-confirm v1:${nonce}:${body.public}`), pub, Buffer.from(body.proof, 'hex')), true);
});

test('the store refusing the replacement is shown plainly and the mismatch stays', async () => {
	const { c, calls } = world({ storeKey: 'f'.repeat(64), replaceError: 'the replacement was not confirmed on this Mac' });

	c.setConfirmKey(async () => 'replace');

	const r = await c.approve('j1');

	assert.equal(r.ok, false);
	assert.equal(r.keyChanged, true);
	assert.match(r.error, /not confirmed on this Mac/);
	assert.equal(c.state.mismatch, true);
	assert.equal(calls.jobDialogs, 0);
});

test('an empty store key is the normal first start: registered with no dialog', async () => {
	const { c, calls } = world({ storeKey: null });

	c.setConfirmKey(async () => { calls.keyDialogs++; return 'cancel'; });

	assert.equal(await c.register(), true);
	assert.equal(calls.keyDialogs, 0);
	assert.deepEqual(calls.posts, ['/api/schedule/approver']);
});

test('a matching key just works, with no dialog and nothing posted', async () => {
	const first = world({ storeKey: null });

	await first.c.register();

	const keyDir = first.dir;
	const calls = { posts: [] };
	const again = createScheduleController({
		keyDir, oldKeyDirs: [], storeUrl: 'http://store', parent: () => null, electron: { safeStorage: storage('same'), Notification: class {}, dialog: {}, app: {} },
		fetchImpl: async (url, init = {}) => { if (init.method === 'POST') calls.posts.push(url); return { ok: true, json: async () => ({ public: first.state.storeKey }) }; }
	});

	assert.equal(await again.register(), true);
	assert.equal(again.state.mismatch, false);
	assert.deepEqual(calls.posts, []);
});
