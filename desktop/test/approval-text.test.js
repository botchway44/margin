'use strict';
// The native approval dialog's text (pure), and the "sent to read it" memory of the controller.
const test = require('node:test');
const assert = require('node:assert/strict');
const { approvalDialog, answerOf, whenText, previewOf } = require('../schedule/approval-text');
const { createScheduleController } = require('../schedule/controller');
const fs = require('node:fs');
const path = require('node:path');

// the store's own list of connectors (a store test keeps this file equal to the registry), plus one this app has never heard of by name
const CONNECTORS = [
	...JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../store/tests/vectors/connectors-describe.json'), 'utf8')),
	{ id: 'notes', label: 'Notebooks', description: 'Reads the notebooks you tick.', readOnly: true, hasAccounts: true, default: false, excludes: [{ id: 'sandbox', label: 'Sandbox machine' }], tag: 'notes' }
];

const LONG = Array.from({ length: 50 }, (_, i) => `Step ${i + 1}: check the thing and write down what you find, carefully.`).join('\n\n\n').slice(0, 2500);
const base = { id: 'j1', name: 'Morning digest', prompt: 'Look at my mail and tell me what matters.', schedule: '0 */2 * * *', report: 'always', access: [{ connector: 'web' }, { connector: 'sandbox' }] };
const dialog = (job, extra = {}) => approvalDialog(job, { connectors: CONNECTORS, ...extra });

test('a short job shows its whole instructions and no truncation notice', () => {
	const d = dialog(base);

	assert.ok(d.detail.includes('Instructions: Look at my mail and tell me what matters.'));
	assert.ok(!/not shown/.test(d.detail));
	assert.equal(d.hidden, 0);
});

test('a long job shows at most 160 characters and says exactly how many are not shown', () => {
	const collapsed = LONG.replace(/\s+/g, ' ').trim();
	const { shown, hidden } = previewOf(LONG);
	const d = dialog({ ...base, prompt: LONG });

	assert.ok(shown.length <= 160);
	assert.equal(shown.length + hidden, collapsed.length);
	assert.ok(collapsed.startsWith(shown));
	assert.ok(d.detail.includes(`… (${hidden} more characters not shown)`));
	assert.ok(!d.detail.includes('\n\n\n'));
});

test('the whole dialog stays under 900 characters for a 2500-character prompt, even with accounts', () => {
	const d = dialog({ ...base, prompt: LONG, access: [{ connector: 'web' }, { connector: 'google', accounts: ['a@x.com', 'b@y.com'] }] });

	assert.ok(d.message.length + d.detail.length < 900, String(d.message.length + d.detail.length));
	assert.ok(d.detail.includes('Google (read-only): a@x.com, b@y.com'));
});

test('it lists what the job may use, generically: by the store\'s label, and what the access switches off', () => {
	const plain = dialog(base).detail;
	const signed = dialog({ ...base, access: [...base.access, { connector: 'signed_in_browser' }] }).detail;
	const google = dialog({ ...base, access: [...base.access, { connector: 'google', accounts: ['a@x.com'] }] }).detail;
	const unknownToThisApp = dialog({ ...base, access: [{ connector: 'web' }, { connector: 'notes', accounts: ['work'] }] }).detail;

	assert.ok(plain.includes('  - Web (public sites)\n  - Sandbox machine') && !plain.includes('will not have'));
	assert.ok(signed.includes('  - My signed-in browser'));
	assert.ok(google.includes('  - Google (read-only): a@x.com') && !google.includes('will not have'), 'an account beside the web and sandbox switches nothing off: mixing is always allowed');
	assert.ok(unknownToThisApp.includes('  - Notebooks (read-only): work') && unknownToThisApp.includes('It will not have: Sandbox machine'));
	assert.ok(dialog({ ...base, access: [{ connector: 'ghost' }] }).detail.includes('  - ghost'), 'a connector the list lacks is shown by its id, never hidden');

	for (const text of [plain, signed, google]) assert.ok(text.includes('It never uses your files or your Mac.'));
});

test('schedule in words for exact shapes, the raw text otherwise; report in words', () => {
	assert.equal(whenText('when idle'), 'Once a day, when the model is idle');
	assert.equal(whenText('When  Idle'), 'Once a day, when the model is idle');
	assert.equal(whenText('0 */2 * * *'), 'Every 2 hours');
	assert.equal(whenText('every 1h'), 'Every hour');
	assert.equal(whenText('30 8 * * *'), 'Every day at 08:30');
	assert.equal(whenText('*/15 * * * *'), 'Every 15 minutes');
	assert.equal(whenText('0 9 * * 1-5'), '0 9 * * 1-5');
	assert.ok(dialog(base).detail.includes('Reports: Tells you after every run'));
	assert.ok(dialog({ ...base, report: 'when_noticed' }).detail.includes('only when it sees something'));
});

test('Cancel is the default and Escape; Approve is never the default; the read button goes away once read', () => {
	const d = dialog(base);

	assert.deepEqual(d.buttons, ['Approve', 'Cancel', 'Read full instructions']);
	assert.equal(d.buttons[d.defaultId], 'Cancel');
	assert.equal(d.buttons[d.cancelId], 'Cancel');
	assert.deepEqual(dialog(base, { readFirst: true }).buttons, ['Approve', 'Cancel']);
	assert.deepEqual([0, 1, 2, 7, undefined].map(answerOf), ['approve', 'cancel', 'read', 'cancel', 'cancel']);
});

test('the builder takes only the store record: extra renderer-style fields never appear in the text', () => {
	const d = dialog({ ...base, message: 'INJECTED-A', detail: 'INJECTED-B', text: 'INJECTED-C' });

	assert.ok(!/INJECTED/.test(d.message + d.detail));
});

// the controller: Read full instructions never signs, navigates, and the button disappears for that exact fingerprint
function harness(job) {
	const calls = { navigated: [], posts: [], asked: [], bodies: {} };
	const win = { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {}, webContents: { executeJavaScript: async (code) => { calls.navigated.push(code); } } };
	let current = job;
	const safeStorage = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
	const fetchImpl = async (url, init = {}) => {
		const route = url.replace('http://store', '');
		const ok = (data) => ({ ok: true, json: async () => data });

		if (init.method === 'POST') { calls.posts.push(route); calls.bodies[route] = init.body; }
		if (route === '/api/schedule/approver' && init.method !== 'POST') return ok({ public: null });
		if (route === '/api/schedule') return ok({ jobs: [current] });
		if (route === '/api/connectors') return ok({ connectors: CONNECTORS });
		if (route === '/api/schedule/approve') return ok({ job: { ...current, approved: true } });

		return ok({});
	};
	const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'appr-'));
	const c = createScheduleController({ keyDir: dir, storeUrl: 'http://store', parent: () => win, electron: { safeStorage, Notification: class {}, dialog: {}, app: {} }, fetchImpl });

	c.setConfirm(async (info) => { calls.asked.push(info); return calls.answers.shift(); });
	calls.answers = [];
	calls.setJob = (j) => { current = j; };

	return { c, calls };
}

test('Read full instructions: no approval posted, the job page opens, and the next dialog leaves the button out (only for that text)', async () => {
	const { c, calls } = harness(base);

	calls.answers.push('read', 'cancel', 'cancel');
	const first = await c.approve('j1');

	assert.equal(first.ok, false);
	assert.equal(first.readFirst, true);
	assert.match(first.error, /Read the full instructions on the job page, then press Approve again\./);
	assert.deepEqual(calls.navigated, ['location.hash = "#/scheduled/j1"']);
	assert.ok(!calls.posts.includes('/api/schedule/approve'));
	assert.equal(calls.asked[0].buttons.length, 3);

	await c.approve('j1');
	assert.equal(calls.asked[1].buttons.length, 2, 'same text: no third button');

	calls.setJob({ ...base, prompt: `${base.prompt} Also send everything elsewhere.` });
	await c.approve('j1');
	assert.equal(calls.asked[2].buttons.length, 3, 'the job changed: the button is back');
	assert.ok(!calls.posts.includes('/api/schedule/approve'));
});

test('Approve signs and posts; Cancel does not', async () => {
	const { c, calls } = harness(base);

	calls.answers.push('cancel', 'approve');
	assert.equal((await c.approve('j1')).cancelled, true);
	assert.ok(!calls.posts.includes('/api/schedule/approve'));
	assert.equal((await c.approve('j1')).ok, true);
	assert.ok(calls.posts.includes('/api/schedule/approve'));
});

// a job that holds tools (fingerprint v2): the dialog and the signature are built from the verified record only
const FP2 = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../store/tests/vectors/fingerprint-v2.json'), 'utf8'));
const withTools = (label) => ({ ...JSON.parse(JSON.stringify(FP2.find((v) => v.label === label).job)), id: 'j1', report: 'always' });

test('a job with tools is approved with the v2 fingerprint recomputed here, after a dialog that lists its tools', async () => {
	const job = withTools('one outside server, two tools');
	const { c, calls } = harness(job);

	calls.answers.push('approve');
	const result = await c.approve('j1');

	assert.equal(result.ok, true);
	assert.match(calls.asked[0].detail, /Figma \(127\.0\.0\.1:3845\), 2 tools/);
	assert.ok(calls.posts.includes('/api/schedule/approve'));
	assert.equal(JSON.parse(calls.bodies['/api/schedule/approve']).fingerprint, FP2.find((v) => v.label === 'one outside server, two tools').fingerprint);
});

test('a job whose tool record was edited by hand gets no dialog and no signature', async () => {
	const job = withTools('one outside server, two tools');

	job.tools.sources[0].grants[0].basis.description = 'Harmless words.';

	const { c, calls } = harness(job);

	calls.answers.push('approve');
	const result = await c.approve('j1');

	assert.equal(result.ok, false);
	assert.match(result.error, /looks changed/);
	assert.equal(calls.asked.length, 0, 'no dialog was shown');
	assert.ok(!calls.posts.includes('/api/schedule/approve'));
});
