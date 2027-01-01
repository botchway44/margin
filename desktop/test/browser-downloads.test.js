// The download handler of the app browser (desktop/browser/downloads.js, C-359): where a download is saved, who it belongs to, the caps, the log and the cleanup.
// A fake download item and a fake store call: no Electron, no network, no real site. The store's own side (names, type, quarantine) is store/tests/browser/test_browser_files.py.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chatFor, createDownloads, hostOf } = require('../browser/downloads');

const MB = 1024 * 1024;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dl-unit-'));

/** An Electron DownloadItem as far as the handler uses it. `finish` writes the bytes where the handler said and ends the download. */
function fakeItem({ url = 'https://docs.example.com/export?token=abc123', filename = 'report.csv', total = 10, mime = 'text/csv' } = {}) {
	const item = new EventEmitter();
	let received = 0;

	item.savePath = null;
	item.cancelled = false;
	item.setSavePath = (p) => { item.savePath = p; };
	item.getURL = () => url;
	item.getFilename = () => filename;
	item.getTotalBytes = () => total;
	item.getReceivedBytes = () => received;
	item.getMimeType = () => mime;
	item.cancel = () => { item.cancelled = true; setImmediate(() => item.emit('done', {}, 'cancelled')); };
	item.progress = (n) => { received = n; item.emit('updated', {}, 'progressing'); };
	item.finish = (bytes = 'a,b\n1,2\n') => { fs.writeFileSync(item.savePath, bytes); received = Buffer.byteLength(bytes); item.emit('done', {}, 'completed'); };
	item.fail = () => item.emit('done', {}, 'interrupted');

	return item;
}

function setup(overrides = {}) {
	const data = tmp();
	const logs = [];
	const calls = [];
	const dl = createDownloads({
		dataDir: data,
		onLog: (line) => logs.push(line),
		saveTo: overrides.saveTo ?? (async (chat, body) => { calls.push({ chat, body }); return { ok: true, path: 'work/downloads/report.csv', name: 'report.csv', size: 8, type: 'csv', host: body.host, notOpened: false }; }),
		...overrides.options
	});

	return { data, logs, calls, dl, staging: path.join(data, 'cache', 'downloads-in') };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

test('a download is first written under a random .part name in the app staging folder, not straight into Downloads', () => {
	const { dl, staging } = setup();
	const item = fakeItem();

	dl.handle(item, { chat: 'chat-1', pageUrl: 'https://docs.example.com/' });
	assert.equal(path.dirname(item.savePath), staging);
	assert.match(path.basename(item.savePath), /^[0-9a-f]{16}\.part$/);
	assert.ok(!item.savePath.includes('Downloads'));
	assert.equal(fs.statSync(staging).mode & 0o777, 0o700);
});

test('when it is done the store is asked to move it, with the host only and the page name', async () => {
	const { dl, calls, staging } = setup();
	const item = fakeItem({ filename: '../../evil.sh' });

	dl.handle(item, { chat: 'chat-1', pageUrl: 'https://docs.example.com/' });
	item.finish();
	await tick();
	assert.equal(calls.length, 1);
	assert.equal(calls[0].chat, 'chat-1');
	assert.deepEqual(Object.keys(calls[0].body).sort(), ['contentType', 'host', 'name', 'staged']);
	assert.equal(calls[0].body.host, 'docs.example.com');
	assert.equal(calls[0].body.name, '../../evil.sh'); // the store cleans it: the desktop never decides a name
	assert.equal(calls[0].body.staged, path.basename(item.savePath));
	assert.ok(!JSON.stringify(calls[0].body).includes('token'));
	assert.deepEqual(dl.take('chat-1').map((n) => n.ok), [true]);
	assert.deepEqual(dl.take('chat-1'), []); // told once
	assert.ok(fs.existsSync(staging));
});

test('the host comes from the address for http, from the inner address for blob:, and from the page for data:', () => {
	assert.equal(hostOf(fakeItem({ url: 'https://Docs.Example.com:8443/a?b=c#d' }), 'https://other.example.com/'), 'docs.example.com:8443');
	assert.equal(hostOf(fakeItem({ url: 'blob:https://app.example.com/1234-abcd' }), 'https://other.example.com/'), 'app.example.com');
	assert.equal(hostOf(fakeItem({ url: 'data:text/csv;base64,YSxiCg==' }), 'https://page.example.com/x?y=1'), 'page.example.com');
	assert.equal(hostOf(fakeItem({ url: 'weird' }), ''), 'unknown');
});

test('a download from a tab no chat drove is handed over with no chat', async () => {
	const { dl, calls } = setup();
	const item = fakeItem();

	dl.handle(item, { chat: null, pageUrl: 'https://docs.example.com/' });
	item.finish();
	await tick();
	assert.equal(calls[0].chat, null);
	assert.deepEqual(dl.take('chat-1'), []); // another chat is never told about it
});

test('a download that says it is over 100 MB up front is cancelled before anything is written', async () => {
	const { dl, calls, logs } = setup();
	const item = fakeItem({ total: 101 * MB });

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	await tick();
	assert.ok(item.cancelled && item.savePath === null);
	assert.equal(calls.length, 0);
	assert.deepEqual(dl.take('chat-1'), [{ ok: false, refused: 'not saved: over 100 MB', host: 'docs.example.com' }]);
	assert.match(logs.join('\n'), /outcome=refused/);
});

test('a stream that passes 100 MB is cancelled as soon as it does, and its .part is removed', async () => {
	const { dl, calls, staging } = setup();
	const item = fakeItem({ total: -1 });

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	fs.writeFileSync(item.savePath, 'partial');
	item.progress(50 * MB);
	assert.equal(item.cancelled, false);
	item.progress(100 * MB + 1);
	assert.equal(item.cancelled, true);
	await tick();
	assert.equal(calls.length, 0);
	assert.deepEqual(fs.readdirSync(staging), []);
	assert.equal(dl.take('chat-1')[0].refused, 'not saved: over 100 MB');
});

test('a download is refused before anything is staged when the disk is nearly full (review g)', async () => {
	const { dl, staging } = setup({ options: { freeBytes: () => 2 * 1024 * MB } });
	const item = fakeItem();

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	await tick();
	assert.ok(item.cancelled && item.savePath === null);
	assert.equal(dl.take('chat-1')[0].refused, 'not saved: the disk is nearly full');
	assert.ok(!fs.existsSync(staging) || fs.readdirSync(staging).length === 0);
	const roomy = setup({ options: { freeBytes: () => 3 * 1024 * MB } });
	const ok = fakeItem();

	roomy.dl.handle(ok, { chat: 'chat-1', pageUrl: '' });
	assert.ok(!ok.cancelled && ok.savePath);
});

test('a fourth download at once is refused with a sentence, and a slot frees when one ends', async () => {
	const { dl } = setup();
	const items = [1, 2, 3].map(() => fakeItem());

	for (const i of items) dl.handle(i, { chat: 'chat-1', pageUrl: '' });
	const fourth = fakeItem();

	dl.handle(fourth, { chat: 'chat-1', pageUrl: '' });
	await tick();
	assert.ok(fourth.cancelled);
	assert.equal(dl.take('chat-1')[0].refused, 'not saved: 3 downloads are already running');
	items[0].finish();
	await tick();
	const fifth = fakeItem();

	dl.handle(fifth, { chat: 'chat-1', pageUrl: '' });
	assert.equal(fifth.cancelled, false);
});

test('a cancelled or failed download leaves no .part behind and says so', async () => {
	const { dl, staging, logs } = setup();
	const a = fakeItem();
	const b = fakeItem();

	dl.handle(a, { chat: 'chat-1', pageUrl: '' });
	dl.handle(b, { chat: 'chat-1', pageUrl: '' });
	fs.writeFileSync(a.savePath, 'x');
	fs.writeFileSync(b.savePath, 'y');
	a.cancel();
	b.fail();
	await tick();
	assert.deepEqual(fs.readdirSync(staging), []);
	assert.equal(dl.take('chat-1').length, 2);
	assert.match(logs.join('\n'), /outcome=cancelled/);
	assert.match(logs.join('\n'), /outcome=failed/);
});

test('when the store cannot be reached the .part is removed and the person-readable sentence says it was not saved', async () => {
	const { dl, staging, logs } = setup({ saveTo: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:8124'); } });
	const item = fakeItem();

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	item.finish();
	await tick();
	assert.deepEqual(fs.readdirSync(staging), []);
	const [note] = dl.take('chat-1');

	assert.equal(note.ok, false);
	assert.ok(!/ECONNREFUSED|127\.0\.0\.1/.test(note.refused), note.refused);
	assert.match(logs.join('\n'), /outcome=failed/);
});

test('one log line for each download: chat, host, name, bytes, type and outcome, and no address, query or token', async () => {
	const { dl, logs } = setup();
	const item = fakeItem({ url: 'https://docs.example.com/export?token=abc123&session=zzz' });

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	item.finish();
	await tick();
	const lines = logs.filter((l) => l.startsWith('download '));

	assert.equal(lines.length, 1);
	assert.match(lines[0], /^download chat=chat-1 host=docs\.example\.com name=report\.csv bytes=8 type=csv outcome=saved$/);
	assert.ok(!/\?|token|session|https?:/.test(lines[0]));
});

test('a refused download logs a clipped, plain name and never the raw page name', async () => {
	const { dl, logs } = setup();
	const item = fakeItem({ total: 200 * MB, filename: '../../a b‮c\n.csv' });

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	await tick();
	const line = logs.find((l) => l.startsWith('download '));

	assert.ok(!/\.\.|‮|\n/.test(line), line);
});

test('leftovers in the staging folder are swept when the handler starts', () => {
	const data = tmp();
	const staging = path.join(data, 'cache', 'downloads-in');

	fs.mkdirSync(staging, { recursive: true });
	fs.writeFileSync(path.join(staging, 'old.part'), 'x');
	createDownloads({ dataDir: data, onLog() {}, saveTo: async () => ({ ok: true }) });
	assert.deepEqual(fs.readdirSync(staging), []);
});

test('settle waits for a download that started during the action, then hands over what finished', async () => {
	const { dl } = setup();
	const since = Date.now() - 1;
	const item = fakeItem();

	dl.handle(item, { chat: 'chat-1', pageUrl: '' });
	setTimeout(() => item.finish(), 60);
	const got = await dl.settle('chat-1', since, { graceMs: 10, maxMs: 2000 });

	assert.equal(got.length, 1);
	assert.equal(got[0].ok, true);
});

test('settle does not wait for a download of another chat, and gives up at the limit', async () => {
	const { dl } = setup();
	const other = fakeItem();
	const mine = fakeItem();

	dl.handle(other, { chat: 'chat-2', pageUrl: '' });
	dl.handle(mine, { chat: 'chat-1', pageUrl: '' });
	const began = Date.now();
	const got = await dl.settle('chat-1', Date.now() - 1, { graceMs: 5, maxMs: 120 });

	assert.deepEqual(got, []); // still running: it will show in the next result
	assert.ok(Date.now() - began < 1000);
	mine.finish();
	await tick();
	assert.equal(dl.take('chat-1').length, 1);
});

// the owner's rule: "once a chat is opened, anything I do there goes into the same chat unless I want to start a new chat"
test('who a download belongs to: the chat whose tool call made it; else the owner of the FRONT tab; else nobody (the app folder)', () => {
	assert.equal(chatFor({ driving: 'chat-a', hidden: false, front: false, owner: 'chat-b' }), 'chat-a'); // an agent action is its own chat's, whatever owns the tab
	assert.equal(chatFor({ driving: null, hidden: false, front: true, owner: 'chat-b' }), 'chat-b'); // the person's click in the tab in front of chat-b
	assert.equal(chatFor({ driving: null, hidden: false, front: false, owner: 'chat-b' }), null); // a tab behind it, a parked tab, a page that starts one by itself in the background: the app folder
	assert.equal(chatFor({ driving: null, hidden: false, front: true, owner: ':draft' }), null); // a tab of the new-chat page that has no chat yet
	assert.equal(chatFor({ driving: null, hidden: false, front: true, owner: null }), null);
	assert.equal(chatFor({ driving: null, hidden: true, front: true, owner: ':job' }), null); // a scheduled job's tab is nobody's
	assert.equal(chatFor({ driving: null, hidden: true, front: true, owner: 'chat-b' }), null); // a hidden tab is nobody's
	assert.equal(chatFor({ driving: null, hidden: false, front: true, owner: '' }), null);
});

const done = async (dl, item) => { item.finish(); await dl.settle('chat-1', 0, { graceMs: 0 }); };

test('a finished download is also saved in the person\'s Downloads folder', async () => {
	const userDir = tmp();
	const flagged = [];
	const { dl } = setup({ options: { userDir, quarantine: async (file) => { flagged.push(file); } } });
	const item = fakeItem();

	dl.handle(item, { chat: 'chat-1' });
	await done(dl, item);
	assert.equal(fs.readFileSync(path.join(userDir, 'report.csv'), 'utf8'), 'a,b\n1,2\n');
	assert.deepEqual(flagged, [path.join(userDir, 'report.csv')]);
});

test('Downloads: a taken name gets a number, a link is never followed, and a page name cannot leave the folder', async () => {
	const userDir = tmp();
	const outside = path.join(tmp(), 'secret.txt');

	fs.writeFileSync(path.join(userDir, 'report.csv'), 'mine');
	fs.symlinkSync(outside, path.join(userDir, 'report (2).csv'));
	const { dl } = setup({ options: { userDir, quarantine: async () => {} } });

	for (const filename of ['report.csv', '../../.evil.sh']) {
		const item = fakeItem({ filename });

		dl.handle(item, { chat: 'chat-1' });
		await done(dl, item);
	}

	assert.equal(fs.readFileSync(path.join(userDir, 'report.csv'), 'utf8'), 'mine');
	assert.ok(!fs.existsSync(outside));
	assert.deepEqual(fs.readdirSync(userDir).sort(), ['evil.sh', 'report (2).csv', 'report (3).csv', 'report.csv']);
});

test('Downloads gets the file even when the chat\'s own caps refuse it, and a cancelled download puts nothing there', async () => {
	const userDir = tmp();
	const { dl } = setup({ saveTo: async () => ({ ok: false, refused: 'not saved: this chat\'s downloads are over 500 MB' }), options: { userDir, quarantine: async () => {} } });
	const kept = fakeItem();

	dl.handle(kept, { chat: 'chat-1' });
	await done(dl, kept);
	const dropped = fakeItem({ filename: 'half.csv' });

	dl.handle(dropped, { chat: 'chat-1' });
	dropped.cancel();
	await dl.settle('chat-1', 0, { graceMs: 0 });
	assert.deepEqual(fs.readdirSync(userDir), ['report.csv']);
});
