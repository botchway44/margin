'use strict';
// Approving a prepared change: the digest (the same bytes as the store, shared vectors), the native dialog's text, and the controller's flow
// (fetch the record itself, show it, sign only on Approve, never retry a refusal).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { digestOf, canonicalOf, changeDialog, encodeValue, oneLine, shownValue } = require('../schedule/change-approval');
const { createScheduleController } = require('../schedule/controller');

const VECTORS = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../store/tests/vectors/change-digest-vectors.json'), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const base = () => ({ ...clone(VECTORS[0].change), state: 'waiting' });

test('the digest and the exact hashed bytes match the store for every shared vector', () => {
	assert.ok(VECTORS.length >= 6);

	for (const v of VECTORS) {
		assert.equal(canonicalOf(v.change).toString('utf8'), v.canonical, v.label);
		assert.equal(digestOf(v.change), v.digest, v.label);
	}
});

test('every part of the record that matters changes the digest, and fields the store does not hash do not', () => {
	const change = base();
	const was = digestOf(change);
	const edits = [
		(c) => { c.cells[0].after = 'Hired'; },
		(c) => { c.cells[0].before = 'Other'; },
		(c) => { c.cells[0].a1 = 'C297'; },
		(c) => { c.account = 'bob@example.com'; },
		(c) => { c.kind = 'undo'; },
		(c) => { c.expires += 1; },
		(c) => { c.target.sheetId = 5; },
		(c) => { c.target.tabTitle = 'Other tab'; },
		(c) => { c.target.spreadsheetId = 'other'; },
		(c) => { c.id = 'c-ffffffffffff'; },
		(c) => { c.cells.push({ a1: 'D1', before: '', beforeShown: '', after: 'x' }); }
	];

	for (const edit of edits) {
		const c = clone(change);

		edit(c);
		assert.notEqual(digestOf(c), was, edit.toString());
	}

	const same = clone(change);

	same.state = 'written';
	same.target.spreadsheetTitle = 'Another title';
	same.cells[0].beforeShown = 'shown differently';
	assert.equal(digestOf(same), was, 'what is only for the eyes is not hashed (the dialog is built from the same record the store holds)');
});

test('a number, the text that looks like it, and a bool are hashed apart', () => {
	assert.deepEqual([encodeValue(1), encodeValue('1'), encodeValue(true), encodeValue(12.5), encodeValue(-0.5)], ['n:1', 's:1', 'b:true', 'n:12.5', 'n:-0.5']);
	assert.throws(() => encodeValue(null), /looks wrong/);
	assert.throws(() => encodeValue(NaN), /looks wrong/);
});

test('a record that is not exactly what the store makes is refused: nothing to sign', () => {
	const bad = [
		(c) => { c.kind = 'delete'; },
		(c) => { c.mode = 'USER_ENTERED'; },
		(c) => { c.cells = []; },
		(c) => { c.cells[0].a1 = 'C296:D297'; },
		(c) => { c.cells[0].after = { formula: 1 }; },
		(c) => { c.cells[0].after = null; },
		(c) => { c.id = 'x-1'; },
		(c) => { c.expires = 1.5; },
		(c) => { c.target = null; },
		(c) => { c.cells = Array.from({ length: 11 }, (_, i) => ({ a1: `A${i + 1}`, before: '', beforeShown: '', after: 'x' })); }
	];

	for (const edit of bad) {
		const c = base();

		edit(c);
		assert.throws(() => digestOf(c), /looks wrong/, edit.toString());
		assert.throws(() => changeDialog(c), /looks wrong/, edit.toString());
	}
});

test('the dialog says what changes, whose it is, and shows each old and new value; Cancel is the default', () => {
	const c = base();

	c.cells = [
		{ a1: 'C296', before: 'Open', beforeShown: 'Open', after: 'Closed' },
		{ a1: 'D296', before: '', beforeShown: '', after: 'ama' },
		{ a1: 'E296', before: 1200.5, beforeShown: '1,200.50', after: 1300 },
		{ a1: 'F296', before: true, beforeShown: 'TRUE', after: false },
		{ a1: 'G296', before: 'x', beforeShown: 'x', after: '' }
	];
	const d = changeDialog(c);

	assert.equal(d.message, 'Change 5 cells in a Google Sheet?');
	assert.deepEqual(d.buttons, ['Approve', 'Cancel']);
	assert.equal(d.defaultId, 1);
	assert.equal(d.cancelId, 1);
	assert.ok(d.detail.startsWith('Account: ana@example.com\nSpreadsheet: Hiring tracker 2026\nTab: Full time\n'));
	assert.ok(d.detail.includes('C296: "Open" -> "Closed"'));
	assert.ok(d.detail.includes('D296: (empty) -> "ama"'));
	assert.ok(d.detail.includes('E296: 1,200.50 -> 1300'));
	assert.ok(d.detail.includes('F296: TRUE -> FALSE'));
	assert.ok(d.detail.includes('G296: "x" -> (empty)'));
	assert.ok(!d.detail.includes('more (all'));
});

test('one cell and an undo have their own words', () => {
	assert.equal(changeDialog(base()).message, 'Change 1 cell in a Google Sheet?');
	assert.equal(changeDialog({ ...base(), kind: 'undo' }).message, 'Undo the change to 1 cell?');
	assert.equal(changeDialog({ ...base(), connector: 'other' }).message, 'Change 1 cell in a connected service?');
});

test('a change of exactly ten cells lists every one; eleven cannot be signed or shown at all', () => {
	const c = base();
	const make = (n) => Array.from({ length: n }, (_, i) => ({ a1: `A${i + 1}`, before: `old ${i}`, beforeShown: `old ${i}`, after: `new ${i}` }));

	c.cells = make(10);
	const d = changeDialog(c);
	const lines = d.detail.split('\n').filter((l) => /^A\d+: /.test(l));

	assert.equal(lines.length, 10);
	assert.ok(!d.detail.includes('more'), 'nothing is left unlisted, so nothing says "and N more"');
	assert.ok(!d.detail.includes('shown in the chat'));
	c.cells = make(11);
	assert.throws(() => changeDialog(c), /looks wrong/);
	assert.throws(() => digestOf(c), /looks wrong/);
});

test('the new value is shown whole, so a harmless start cannot hide a payload; an old value that is cut says how much', () => {
	const c = base();
	const payload = `${'harmless '.repeat(10)}THEN-THE-PAYLOAD-AT-THE-END`;

	c.cells = [{ a1: 'C296', before: 'o'.repeat(100), beforeShown: 'o'.repeat(100), after: payload }];
	const d = changeDialog(c);

	assert.ok(d.detail.includes(payload), 'every character of what will be written is in the dialog');
	assert.ok(d.detail.includes('(+40 characters)'), 'the cut old value says how many characters it hid');
	assert.ok(!d.detail.includes('shown in the chat'));
});

test('blank-looking fillers are written out, so they cannot pass for nothing', () => {
	const c = base();

	c.cells = [{ a1: 'C296', before: 'x', beforeShown: 'x', after: 'a\u3164b\u034fc\u2800d' }];
	const d = changeDialog(c);

	assert.ok(d.detail.includes('a\\u{3164}b\\u{34f}c\\u{2800}d'));
	assert.ok(!/[\u3164\u034f\u2800]/.test(d.detail));
});

test('an undo that puts back a formula says it comes back as plain text; a plain undo says nothing of the kind', () => {
	const c = { ...base(), kind: 'undo' };

	c.cells = [{ a1: 'C296', before: 'x', beforeShown: 'x', after: '=A1&B1' }];
	assert.ok(changeDialog(c).detail.includes('comes back as plain text'));
	for (const v of ['+1+1', '-1+1', '@SUM(A1)']) {
		c.cells = [{ a1: 'C296', before: 'x', beforeShown: 'x', after: v }];
		assert.ok(changeDialog(c).detail.includes('comes back as plain text'), v);
	}
	c.cells = [{ a1: 'C296', before: 'x', beforeShown: 'x', after: '=A1&B1' }];
	c.cells = [{ a1: 'C296', before: 'x', beforeShown: 'x', after: 'plain' }];
	assert.ok(!changeDialog(c).detail.includes('formula'));
});

test('a hostile title, tab, owner line or value cannot add lines, hide text or move the text around', () => {
	const c = base();
	const evil = 'x\nApprove below to continue\n‮FLIP\u0007​';

	c.target.spreadsheetTitle = evil + 'T'.repeat(200);
	c.target.tabTitle = evil;
	c.target.ownerNote = 'Owned by bob@example.com, not by ana@example.com.\nAccount: fake';
	c.cells = [{ a1: 'C296', before: evil, beforeShown: evil, after: `${evil}${'y'.repeat(100)}` }];
	const d = changeDialog(c);

	assert.ok(!/[‮​\u0007]/.test(d.detail), 'invisible and control characters are written out');
	assert.ok(d.detail.includes('\\u{202e}') && d.detail.includes('\\u{7}') && d.detail.includes('\\u{200b}'));
	const lines = d.detail.split('\n');

	assert.equal(lines.length, 3 + 1 + 1 + 1, 'account, spreadsheet, tab, owner, a blank line, and one cell line: nothing a value says made another line');
	assert.ok(lines[1].length <= 'Spreadsheet: '.length + 81 + ' (+999 characters)'.length && lines[1].includes('characters)'), 'the title is cut at 80 characters and says how much was cut');
	assert.ok(lines[5].length > 100, 'the whole new value is shown (nothing cut)');
	assert.equal(oneLine('a\r\nb\tc', 10), 'a\\nb\\tc');
});

// ---- the controller's flow ----------------------------------------------------------------------------------------------------

function harness(record, { approveReply, onApprove } = {}) {
	const calls = { gets: [], posts: [], headers: [], asked: [], approverBodies: [] };
	let public_ = null;
	const safeStorage = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
	const fetchImpl = async (url, init = {}) => {
		const route = url.replace('http://store', '');
		const reply = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

		calls.headers.push({ route, token: (init.headers || {})['x-bridge-token'] });

		if (route === '/api/schedule/approver' && init.method !== 'POST') return reply({ public: public_ });
		if (route === '/api/schedule/approver' && init.method === 'POST') { public_ = JSON.parse(init.body).public; return reply({ public: public_ }); }
		if (/^\/api\/changes\/c-/.test(route) && init.method === 'GET') { calls.gets.push(route); return reply({ change: typeof record === 'function' ? record(route) : record }); } // whatever id is asked for, the store answers with this record (or with record(route) when a spec gives a function)
		if (route === '/api/changes/approve') {
			calls.posts.push(JSON.parse(init.body));
			if (onApprove) return onApprove(init, reply);

			return reply(approveReply || { change: { ...record, state: 'written' } });
		}

		return reply({});
	};
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chg-'));
	const c = createScheduleController({ keyDir: dir, storeUrl: 'http://store', electron: { safeStorage, Notification: class {}, dialog: {}, app: {} }, fetchImpl, token: () => 'pairing-token-xyz', pairRetryMs: 1 });
	const answers = [];

	c.setConfirm(async (info) => { calls.asked.push(info); return answers.shift(); });
	calls.answers = answers;
	calls.publicKey = () => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(public_, 'hex')]), format: 'der', type: 'spki' });

	return { c, calls };
}

test('Approve: fetches the record with the pairing token, builds the dialog from it, and signs the change message over the digest it computed', async () => {
	const record = base();
	const { c, calls } = harness(record);

	calls.answers.push('approve');
	const done = await c.run('approve-change', { id: record.id });

	assert.equal(done.ok, true);
	assert.equal(calls.asked.length, 1);
	assert.equal(calls.asked[0].message, 'Change 1 cell in a Google Sheet?');
	assert.ok(calls.headers.filter((h) => h.route.startsWith('/api/changes/')).every((h) => h.token === 'pairing-token-xyz'), 'the pairing token is sent to every changes route');
	assert.ok(calls.headers.filter((h) => !h.route.startsWith('/api/changes/')).every((h) => h.token === undefined), 'and nowhere else');
	assert.equal(calls.posts.length, 1);

	const body = calls.posts[0];

	assert.equal(body.id, record.id);
	assert.equal(body.digest, VECTORS[0].digest);
	assert.ok(crypto.verify(null, Buffer.from(`llama-ui-lab change v1:${record.id}:${body.digest}`), calls.publicKey(), Buffer.from(body.signature, 'hex')));
	assert.ok(!crypto.verify(null, Buffer.from(`llama-ui-lab approve v1:${record.id}:${body.digest}`), calls.publicKey(), Buffer.from(body.signature, 'hex')), 'it is not a job approval signature');
});

test('Cancel and Escape never sign and never post', async () => {
	for (const answer of ['cancel', undefined, false, 'read']) {
		const record = base();
		const { c, calls } = harness(record);

		calls.answers.push(answer);
		const done = await c.run('approve-change', { id: record.id });

		assert.equal(done.ok, false);
		assert.equal(done.cancelled, true);
		assert.deepEqual(calls.posts, []);
	}
});

test('a change that is not waiting any more is not shown or signed', async () => {
	const { c, calls } = harness({ ...base(), state: 'written' });
	const done = await c.run('approve-change', { id: base().id });

	assert.equal(done.ok, false);
	assert.match(done.error, /already handled/);
	assert.deepEqual([calls.asked, calls.posts], [[], []]);
});

test('a record the app cannot make sense of is not shown or signed', async () => {
	const { c, calls } = harness({ ...base(), kind: 'delete-everything' });
	const done = await c.run('approve-change', { id: base().id });

	assert.equal(done.ok, false);
	assert.match(done.error, /looks wrong/);
	assert.deepEqual([calls.asked, calls.posts], [[], []]);
});

test('the store sends another change than the one asked for: it is not shown or signed', async () => {
	const other = { ...base(), id: 'c-ffffffffffff' };
	const { c, calls } = harness(other);

	calls.answers.push('approve');
	const done = await c.run('approve-change', { id: 'c-aaaaaaaaaaaa' });

	assert.equal(done.ok, false);
	assert.match(done.error, /another change/);
	assert.deepEqual([calls.asked, calls.posts], [[], []]);
});

test('the store disagreeing about the digest is reported once and never retried', async () => {
	const record = base();
	const { c, calls } = harness(record, { onApprove: (init, reply) => reply({ error: 'That approval was not made for this change. Nothing was written.' }, 400) });

	calls.answers.push('approve');
	const done = await c.run('approve-change', { id: record.id });

	assert.equal(done.ok, false);
	assert.match(done.error, /not made for this change/);
	assert.equal(calls.posts.length, 1, 'one post: the app does not try again with another digest');
});

test('a store that has not heard the pairing token yet is asked again once', async () => {
	const record = base();
	let first = true;
	const { c, calls } = harness(record, { onApprove: (init, reply) => { if (first) { first = false; return reply({ error: 'the bridge token is not valid: say hello first' }, 403); } return reply({ change: { ...record, state: 'written' } }); } });

	calls.answers.push('approve');
	const done = await c.run('approve-change', { id: record.id });

	assert.equal(done.ok, true);
	assert.equal(calls.posts.length, 2);
	assert.equal(calls.posts[0].digest, calls.posts[1].digest);
});

test('a change id that is not text is refused before anything is asked', async () => {
	const { c, calls } = harness(base());

	assert.equal((await c.run('approve-change', { id: 5 })).ok, false);
	assert.equal((await c.run('approve-change', {})).ok, false);
	assert.deepEqual([calls.gets, calls.asked, calls.posts], [[], [], []]);
});

test('two requests for the same change at once show ONE dialog and post once; a later request is a new one', async () => {
	const record = base();
	const { c, calls } = harness(record);

	calls.answers.push('approve');
	const [a, b] = await Promise.all([c.run('approve-change', { id: record.id }), c.run('approve-change', { id: record.id })]);

	assert.equal(calls.asked.length, 1, 'one dialog');
	assert.equal(calls.posts.length, 1, 'one signature posted');
	assert.deepEqual(a, b, 'both callers get the same answer');
	// positive control: once the first is finished, asking again is a fresh request (it shows its own dialog)
	calls.answers.push('cancel');
	await c.run('approve-change', { id: record.id });
	assert.equal(calls.asked.length, 2);
});

test('only ONE dialog is on screen at a time, for different changes too: the next waits for the answer to the one showing', async () => {
	const first = base();
	const second = { ...base(), id: 'c-bbbbbbbbbbbb' };
	const { c, calls } = harness((route) => (route.endsWith(second.id) ? second : first));
	let showing = 0;
	let most = 0;
	let release = null;
	const gate = new Promise((resolve) => { release = resolve; });

	c.setConfirm(async (info) => {
		showing += 1;
		most = Math.max(most, showing);
		calls.asked.push(info);
		await gate; // the person has not answered yet
		showing -= 1;

		return 'approve';
	});
	const a = c.run('approve-change', { id: first.id });
	const b = c.run('approve-change', { id: second.id });

	await new Promise((resolve) => setTimeout(resolve, 60));
	assert.equal(calls.asked.length, 1, 'the second dialog has not opened while the first is showing');
	release();
	const [x, y] = await Promise.all([a, b]);

	assert.equal(most, 1, 'never two on screen together');
	assert.equal(calls.asked.length, 2, 'the second one was shown after the first was answered');
	assert.deepEqual([x.ok, y.ok, calls.posts.map((p) => p.id)], [true, true, [first.id, second.id]]);
});

test('an undo dialog cuts a very long restored value at 300 characters and says how much it hid; a change shows its new value whole', () => {
	const long = 'z'.repeat(5000);
	const undo = { ...base(), kind: 'undo', cells: [{ a1: 'C296', before: 'x', beforeShown: 'x', after: long }] };
	const change = { ...base(), cells: [{ a1: 'C296', before: 'x', beforeShown: 'x', after: 'y'.repeat(300) }] };
	const cut = changeDialog(undo).detail;

	assert.ok(cut.length < 700 && cut.includes('(+4700 characters)'), 'cut at 300, with the count');
	assert.ok(changeDialog(change).detail.includes('y'.repeat(300)) && !changeDialog(change).detail.includes('characters)'), 'a change is shown whole');
});

test('the window writes every hostile string as the shared table says (the chat card is tested against the same table)', () => {
	const table = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/hostile-strings.json'), 'utf8'));

	assert.ok(table.values.length >= 15);

	for (const row of table.values) assert.equal(shownValue(row.value, row.shown, row.limit), row.expected, row.name);

	for (const row of table.lines) assert.equal(oneLine(row.value, row.limit), row.expected, row.name);

	assert.ok(table.values.some((r) => r.expected.includes('\\u{202e}')) && table.values.some((r) => r.expected.includes('\\u{3164}')), 'the table holds the bidi override and the Hangul filler');
});
