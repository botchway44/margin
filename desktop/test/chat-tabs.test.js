'use strict';
// chat-tabs.js: who owns a tab, the tab each chat shows, which pages to close over the limit, and what may be saved (C-386).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DRAFT, JOB, createChatTabs, parseSaved, savedAddress } = require('../browser/chat-tabs');
const { createSaver, readSaved } = require('../browser/chat-tabs-file');

const make = (maxLive = 16) => createChatTabs({ maxLive });

test('a tab has one owner and each chat shows its own tab', () => {
	const reg = make();

	reg.add({ id: 1, chat: 'a' });
	reg.add({ id: 2, chat: 'b' });
	reg.add({ id: 3, chat: 'a' });
	reg.setActive('a', 1);
	reg.setActive('b', 1); // a tab of another chat is refused
	assert.deepEqual(reg.idsOf('a'), [1, 3]);
	assert.equal(reg.ownerOf(2), 'b');
	assert.equal(reg.activeOf('a'), 1);
	assert.equal(reg.activeOf('b'), null);
	reg.setActive('b', 2);
	assert.equal(reg.activeOf('b'), 2);
});

test('closing the tab in front shows the last one the chat has; a job tab is never shown', () => {
	const reg = make();

	reg.add({ id: 1, chat: 'a' });
	reg.add({ id: 2, chat: 'a' });
	reg.add({ id: 3, chat: JOB, job: true });
	reg.setActive('a', 2);
	reg.setActive(JOB, 3);
	assert.equal(reg.activeOf(JOB), null);
	assert.equal(reg.remove(2), 1);
	assert.equal(reg.activeOf('a'), 1);
	assert.equal(reg.remove(1), null);
});

test('the new-chat page hands its tabs to the chat that was made', () => {
	const reg = make();

	reg.add({ id: 1, chat: DRAFT });
	reg.setActive(DRAFT, 1);
	reg.adopt(DRAFT, 'c1');
	assert.deepEqual(reg.idsOf(DRAFT), []);
	assert.equal(reg.ownerOf(1), 'c1');
	assert.equal(reg.activeOf('c1'), 1);
});

test('a deleted chat loses its tabs and no other chat is touched', () => {
	const reg = make();

	reg.add({ id: 1, chat: 'a' });
	reg.add({ id: 2, chat: 'b' });
	assert.deepEqual(reg.dropChat('a'), [1]);
	assert.equal(reg.get(1), null);
	assert.equal(reg.ownerOf(2), 'b');
});

test('over the limit the least recently shown page closes; the ones in use, and job tabs, never do', () => {
	const reg = make(3);

	for (let id = 1; id <= 5; id++) reg.add({ id, chat: id % 2 ? 'a' : 'b' });
	reg.add({ id: 6, chat: JOB, job: true });
	[3, 1, 5, 2, 4].forEach((id) => reg.shown(id)); // 3 is the oldest, then 1, 5, 2, 4
	assert.equal(reg.liveCount(), 6);
	assert.deepEqual(reg.toSuspend(new Set([4])), [3, 1, 5]); // 6 over: three closed, the job's is left
	assert.deepEqual(reg.toSuspend(new Set([3, 1, 5, 2, 4])), []); // everything protected: nothing is closed
	reg.suspend(3, { url: 'https://x.test/a', title: 'A' });
	assert.equal(reg.get(3).live, false);
	assert.equal(reg.liveCount(), 5);
	reg.wake(3);
	assert.equal(reg.liveCount(), 6);
});

test('only http(s) addresses are kept, and with no query string, fragment or password', () => {
	assert.equal(savedAddress('https://u:p@site.test/docs/q?token=abc#frag'), 'https://site.test/docs/q');
	assert.equal(savedAddress('http://site.test'), 'http://site.test/');
	for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'about:blank', 'data:text/html,hi', 'nonsense', '']) assert.equal(savedAddress(bad), null, bad);
	assert.equal(savedAddress(`https://site.test/${'ab/'.repeat(800)}`), null);
});

test('the saved record: addresses only, no job or draft tabs, live pages read as they are now', () => {
	const reg = make();

	reg.add({ id: 1, chat: 'a' });
	reg.add({ id: 2, chat: 'a', live: false, url: 'https://x.test/two?k=secret', title: 'Two' });
	reg.add({ id: 3, chat: DRAFT });
	reg.add({ id: 4, chat: JOB, job: true });
	reg.add({ id: 5, chat: 'b' });
	reg.setActive('a', 2);
	const saved = reg.toSaved((id) => ({ url: id === 5 ? 'file:///etc/hosts' : `https://live.test/${id}?t=1#h`, title: `T${id}` }));

	assert.deepEqual({ ...saved }, { a: { tabs: [{ url: 'https://live.test/1', title: 'T1' }, { url: 'https://x.test/two', title: 'Two' }], active: 1 } });
	assert.equal(JSON.stringify(saved).includes('secret'), false);
});

test('the round trip: every restored tab is not loaded yet, the active one is kept', () => {
	const reg = make();
	let next = 10;

	assert.equal(reg.restore(JSON.stringify({ a: { tabs: [{ url: 'https://x.test/1', title: 'One' }, { url: 'https://x.test/2', title: 'Two' }], active: 1 } }), () => next++), 2);
	assert.deepEqual(reg.idsOf('a'), [10, 11]);
	assert.equal(reg.activeOf('a'), 11);
	assert.equal(reg.get(10).live, false);
	assert.equal(reg.get(10).title, 'One');
});

test('a damaged or hostile file is read as nothing, and odd entries are left out', () => {
	for (const bad of ['', 'not json', '[]', 'null', '42', '"x"', '{"a":', 'x'.repeat(2_000_000)]) assert.deepEqual({ ...parseSaved(bad) }, {}, bad.slice(0, 20));
	const parsed = parseSaved(JSON.stringify({
		'bad chat!': { tabs: [{ url: 'https://x.test/', title: 'x' }] },
		[DRAFT]: { tabs: [{ url: 'https://x.test/', title: 'x' }] },
		ok: { tabs: [{ url: 'file:///etc/passwd', title: 'x' }, { url: 'https://x.test/p?tok=1', title: 7 }, null, 'text'], active: 'two' },
		empty: { tabs: [] },
		wrong: { tabs: 'no' }
	}));

	assert.deepEqual({ ...parsed }, { ok: { tabs: [{ url: 'https://x.test/p', title: '' }], active: 0 } });
	const many = {};

	for (let i = 0; i < 300; i++) many[`c${i}`] = { tabs: Array.from({ length: 30 }, (_, n) => ({ url: `https://x.test/${n}`, title: 't' })) };
	const kept = parseSaved(JSON.stringify(many));

	assert.equal(Object.keys(kept).length, 200);
	assert.equal(kept.c0.tabs.length, 12);
});

test('a saved file over 512 KB drops the least recently shown chats until it fits', () => {
	const reg = make();
	let id = 1;

	for (let c = 0; c < 200; c++) {
		for (let n = 0; n < 12; n++) {
			reg.add({ id, chat: `chat${c}`, live: false, url: `https://x.test/${'p'.repeat(1900)}`, title: 't'.repeat(200) });
			reg.shown(id++);
		}
	}
	const saved = reg.toSaved(() => null);
	const size = JSON.stringify(saved).length;

	assert.ok(size <= 512 * 1024, String(size));
	assert.ok(saved.chat199, 'the newest chat is kept');
	assert.equal(saved.chat0, undefined, 'the oldest is dropped');
});

test('the file is written atomically, for this user only, and not again when nothing changed', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-tabs-'));
	const file = path.join(dir, 'browser-tabs.json');
	let state = { a: { tabs: [{ url: 'https://x.test/', title: 'x' }], active: 0 } };

	try {
		const saver = createSaver({ file, build: () => state, delayMs: 5 });

		saver.flush();
		assert.equal(fs.statSync(file).mode & 0o777, 0o600);
		assert.deepEqual(JSON.parse(readSaved(file)), state);
		assert.deepEqual(fs.readdirSync(dir), ['browser-tabs.json'], 'no temp file left behind');
		const before = fs.statSync(file).mtimeMs;

		saver.flush();
		assert.equal(fs.statSync(file).mtimeMs, before);
		const idle = createSaver({ file, build: () => ({ other: 1 }), delayMs: 5 });

		idle.settle(); // nothing changed in this one: it must not overwrite what is there
		assert.deepEqual(JSON.parse(readSaved(file)), state);
		idle.touch();
		idle.settle(); // a change was waiting: written now
		assert.deepEqual(JSON.parse(readSaved(file)), { other: 1 });
		saver.flush();
		state = {};
		saver.flush();
		assert.equal(readSaved(file), '{}');
		// not a plain file, too big, missing: nothing is read
		assert.equal(readSaved(path.join(dir, 'none.json')), null);
		fs.writeFileSync(path.join(dir, 'big.json'), 'x'.repeat(1024 * 1024 + 1));
		assert.equal(readSaved(path.join(dir, 'big.json')), null);
		fs.symlinkSync(file, path.join(dir, 'link.json'));
		assert.equal(readSaved(path.join(dir, 'link.json')), null);
	} finally {
		fs.rmSync(dir, { force: true, recursive: true });
	}
});

test('the agent scope: an agent reaches only its own chat\'s tabs; the answer for another chat\'s tab is the answer for no tab', () => {
	const reg = make();

	reg.add({ id: 1, chat: 'a' });
	reg.add({ id: 2, chat: 'b' });
	reg.add({ id: 3, chat: JOB, job: true });
	reg.add({ id: 4, chat: DRAFT });
	const agent = (chat) => ({ agentChat: chat, openKey: 'b' });

	assert.equal(reg.reach(1, agent('a')).id, 1);
	assert.equal(reg.reach(2, agent('a')), null); // b's tab, even though b is the chat on screen
	assert.equal(reg.reach(1, agent('b')), null);
	assert.equal(reg.reach(3, agent('a')), null); // a job's tab is no chat's
	assert.equal(reg.reach(4, agent('a')), null);
	assert.equal(reg.reach(99, agent('a')), null); // the same null as an id that was never made
	// the person (and the signed-in bridge, which has no chat): the open chat's tabs and a job's, never another chat's
	assert.equal(reg.reach(2, { openKey: 'b' }).id, 2);
	assert.equal(reg.reach(3, { openKey: 'b' }).id, 3);
	assert.equal(reg.reach(1, { openKey: 'b' }), null);
	assert.equal(reg.reach(4, { openKey: DRAFT }).id, 4);
});

test('a path that carries a secret is never saved: the page is kept by its site only', () => {
	const hex = 'a'.repeat(16);
	const keep = ['https://x.test/docs/intro', 'https://x.test/how-it-works/pricing', 'https://x.test/cap/c1/3', 'https://x.test/'];

	for (const url of keep) assert.equal(savedAddress(url), new URL(url).href, url);
	for (const url of [
		`https://x.test/reset/${hex}`, 'https://x.test/reset/abc', 'https://x.test/u/Zm9vYmFyYmF6cXV4MTIzNDU2', 'https://x.test/a/550e8400-e29b-41d4-a716-446655440000',
		'https://x.test/magic-link', 'https://x.test/account/verify', 'https://x.test/join/invite/xyz', 'https://x.test/oauth/callback', 'https://x.test/s/SESSION', 'https://x.test/t/1234567890abcdef12',
		'https://x.test/x/%72eset/abc',
		// short tokens, share and confirm links, one-letter prefixes, short-link sites, meeting codes, "~" tokens, passphrase tokens
		'https://www.dropbox.com/s/abc123def456ghi/file.pdf', 'https://x.test/share/Xy7Kp2Lm9Qw', 'https://x.test/confirm/8f3k2m9q1z', 'https://x.test/unsubscribe/x8Kq2P', 'https://discord.gg/abcd1234',
		'https://discord.gg/abcdefgh', 'https://meet.google.com/abc-defg-hij', 'https://x.test/j/4821937', 'https://x.test/n/a1b2c3d4', 'https://x.test/p/user~Ab3dEf', 'https://x.test/activate/now',
		'https://x.test/tickets/12', 'https://x.test/dl/report', 'https://x.test/access/granted', 'https://x.test/correct-horse-battery-staple', 'https://x.test/files/annual-report-2024-final.pdf'
	]) assert.equal(savedAddress(url), 'https://x.test/'.replace('x.test', new URL(url).host), url);
});

test('a chat called __proto__ is only a name, in a saved file and in a record to save', () => {
	const hostile = '{"__proto__":{"tabs":[{"url":"https://x.test/","title":"x"}],"active":0},"constructor":{"tabs":[{"url":"https://y.test/","title":"y"}]}}';
	const parsed = parseSaved(hostile);

	assert.equal({}.tabs, undefined); // Object.prototype is untouched
	assert.equal(Object.getPrototypeOf(parsed), null);
	assert.equal(Object.keys(parsed).length, 2);
	const reg = make();
	let next = 1;

	reg.restore(hostile, () => next++);
	const saved = reg.toSaved(() => null);

	assert.equal(JSON.parse(JSON.stringify(saved)).constructor.tabs[0].url, 'https://y.test/');
	assert.equal({}.tabs, undefined);
});

test('a late change after dispose writes nothing, and the temp name is not predictable', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-tabs-'));
	const file = path.join(dir, 'browser-tabs.json');

	try {
		let state = { a: { tabs: [{ url: 'https://x.test/', title: 'x' }], active: 0 } };
		const saver = createSaver({ file, build: () => state, delayMs: 5 });

		saver.flush();
		state = {};
		saver.settle(); // nothing waiting: nothing written
		saver.dispose();
		saver.touch();
		saver.flush();
		assert.deepEqual(JSON.parse(readSaved(file)), { a: { tabs: [{ url: 'https://x.test/', title: 'x' }], active: 0 } });
		// a file or link where the temp would go is never followed: the name is random each time
		fs.symlinkSync('/nonexistent-target', `${file}.${process.pid}.tmp`);
		createSaver({ file, build: () => ({ b: 1 }) }).flush();
		assert.deepEqual(JSON.parse(readSaved(file)), { b: 1 });
		assert.equal(fs.lstatSync(`${file}.${process.pid}.tmp`).isSymbolicLink(), true);
	} finally {
		fs.rmSync(dir, { force: true, recursive: true });
	}
});
