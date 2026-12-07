'use strict';
// The native approval dialog's text (pure), and the "sent to read it" memory of the controller.
const test = require('node:test');
const assert = require('node:assert/strict');
const { approvalDialog, answerOf, whenText, previewOf } = require('../schedule/approval-text');
const { createScheduleController } = require('../schedule/controller');

const LONG = Array.from({ length: 50 }, (_, i) => `Step ${i + 1}: check the thing and write down what you find, carefully.`).join('\n\n\n').slice(0, 2500);
const base = { id: 'j1', name: 'Morning digest', prompt: 'Look at my mail and tell me what matters.', schedule: '0 */2 * * *', report: 'always' };

test('a short job shows its whole instructions and no truncation notice', () => {
	const d = approvalDialog(base);

	assert.ok(d.detail.includes('Instructions: Look at my mail and tell me what matters.'));
	assert.ok(!/not shown/.test(d.detail));
	assert.equal(d.hidden, 0);
});

test('a long job shows at most 160 characters and says exactly how many are not shown', () => {
	const collapsed = LONG.replace(/\s+/g, ' ').trim();
	const { shown, hidden } = previewOf(LONG);
	const d = approvalDialog({ ...base, prompt: LONG });

	assert.ok(shown.length <= 160);
	assert.equal(shown.length + hidden, collapsed.length);
	assert.ok(collapsed.startsWith(shown));
	assert.ok(d.detail.includes(`… (${hidden} more characters not shown)`));
	assert.ok(!d.detail.includes('\n\n\n'));
});

test('the whole dialog stays under 900 characters for a 2500-character prompt, even with accounts', () => {
	const d = approvalDialog({ ...base, prompt: LONG, googleAccounts: ['b@y.com', 'A@x.com'] }, { services: 'mail, calendar' });

	assert.ok(d.message.length + d.detail.length < 900, String(d.message.length + d.detail.length));
	assert.ok(d.detail.includes('Reads your mail, calendar (read-only) for: a@x.com, b@y.com'));
});

test('capability lines: Google accounts, signed-in, and neither', () => {
	const neither = approvalDialog(base).detail;
	const signed = approvalDialog({ ...base, signedIn: true }).detail;
	const google = approvalDialog({ ...base, googleAccounts: ['a@x.com'] }, { services: 'mail' }).detail;

	assert.ok(neither.includes('hidden browser, signed out') && !neither.includes('Reads your') && !neither.includes('act as you'));
	assert.ok(signed.includes('act as you on sites you are logged in to') && signed.includes('only while this app is open') && !signed.includes('Reads your'));
	assert.ok(google.includes('Reads your mail (read-only) for: a@x.com') && google.includes('hidden browser, signed out'));

	for (const text of [neither, signed, google]) assert.ok(text.includes('It never uses your files or your Mac.'));
});

test('schedule in words for exact shapes, the raw text otherwise; report in words', () => {
	assert.equal(whenText('0 */2 * * *'), 'Every 2 hours');
	assert.equal(whenText('every 1h'), 'Every hour');
	assert.equal(whenText('30 8 * * *'), 'Every day at 08:30');
	assert.equal(whenText('*/15 * * * *'), 'Every 15 minutes');
	assert.equal(whenText('0 9 * * 1-5'), '0 9 * * 1-5');
	assert.ok(approvalDialog(base).detail.includes('Reports: Tells you after every run'));
	assert.ok(approvalDialog({ ...base, report: 'when_noticed' }).detail.includes('only when it sees something'));
});

test('Cancel is the default and Escape; Approve is never the default; the read button goes away once read', () => {
	const d = approvalDialog(base);

	assert.deepEqual(d.buttons, ['Approve', 'Cancel', 'Read full instructions']);
	assert.equal(d.buttons[d.defaultId], 'Cancel');
	assert.equal(d.buttons[d.cancelId], 'Cancel');
	assert.deepEqual(approvalDialog(base, { readFirst: true }).buttons, ['Approve', 'Cancel']);
	assert.deepEqual([0, 1, 2, 7, undefined].map(answerOf), ['approve', 'cancel', 'read', 'cancel', 'cancel']);
});

test('the builder takes only the store record: extra renderer-style fields never appear in the text', () => {
	const d = approvalDialog({ ...base, message: 'INJECTED-A', detail: 'INJECTED-B', text: 'INJECTED-C' });

	assert.ok(!/INJECTED/.test(d.message + d.detail));
});

// the controller: Read full instructions never signs, navigates, and the button disappears for that exact fingerprint
function harness(job) {
	const calls = { navigated: [], posts: [], asked: [] };
	const win = { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {}, webContents: { executeJavaScript: async (code) => { calls.navigated.push(code); } } };
	let current = job;
	const safeStorage = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
	const fetchImpl = async (url, init = {}) => {
		const route = url.replace('http://store', '');
		const ok = (data) => ({ ok: true, json: async () => data });

		if (init.method === 'POST') calls.posts.push(route);
		if (route === '/api/schedule/approver' && init.method !== 'POST') return ok({ public: null });
		if (route === '/api/schedule') return ok({ jobs: [current] });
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
