'use strict';
// Show in Finder (reveal.js): what the chat page may ask, and what is checked again before Finder is told anything. A fake store answers, a fake shell
// records, and the folders are real temporary ones (real links). Nothing here may ever reach shell.openPath or shell.openExternal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createReveal, GONE, REFUSED } = require('../reveal');

const CHAT = 'aaaaaaaa-1111-4111-8111-111111111111';

/** A data folder with a chat's file, a chat folder, a link and a folder outside. `answer` is what the fake store says. */
function setup() {
	const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reveal-test-')));
	const data = path.join(base, 'data');
	const work = path.join(data, 'chats', CHAT, 'work');
	const outside = path.join(base, 'outside');

	fs.mkdirSync(path.join(work, 'charts'), { recursive: true });
	fs.mkdirSync(outside);
	fs.writeFileSync(path.join(work, 'report.md'), 'x');
	fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');

	const calls = { shown: [], asked: [], opened: [] };
	const shell = {
		showItemInFolder: (p) => calls.shown.push(p),
		openPath: (p) => calls.opened.push(p),
		openExternal: (u) => calls.opened.push(u)
	};
	const state = { status: 200, body: { path: path.join(work, 'report.md'), kind: 'file', chatRoot: path.join(data, 'chats', CHAT) }, token: 'pair-token-pair-token' };
	const fetchFake = async (url, init) => {
		calls.asked.push({ url, init });
		if (state.status === 'boom') throw new Error('down');

		return { status: state.status, ok: state.status >= 200 && state.status < 300, json: async () => state.body };
	};
	const reveal = createReveal({ fetch: fetchFake, storeUrl: 'http://store.test', token: () => state.token, shell, dataDir: data, fs });

	return { base, data, work, outside, calls, state, reveal, done: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('a file of the chat is revealed with the exact path the store gave, and nothing is opened', async () => {
	const t = setup();

	try {
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: true });
		assert.deepEqual(t.calls.shown, [path.join(t.work, 'report.md')]);
		assert.deepEqual(t.calls.opened, []);
		const [{ url, init }] = t.calls.asked;

		assert.equal(url, 'http://store.test/api/artifacts/reveal');
		assert.equal(init.headers['x-bridge-token'], 'pair-token-pair-token');
		assert.deepEqual(JSON.parse(init.body), { chat: CHAT, path: 'work/report.md' });
	} finally {
		t.done();
	}
});

test('a folder is revealed (selected in its parent), never opened', async () => {
	const t = setup();

	try {
		t.state.body = { path: path.join(t.work, 'charts'), kind: 'dir', chatRoot: path.join(t.data, 'chats', CHAT) };
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/charts' }), { ok: true });
		assert.deepEqual(t.calls.shown, [path.join(t.work, 'charts')]);
		assert.deepEqual(t.calls.opened, []);
	} finally {
		t.done();
	}
});

test('what the page may send: a chat id and a relative path; an absolute path, ~, NUL, a bad id and a long path never reach the store', async () => {
	const t = setup();

	try {
		const bad = [
			{ chat: CHAT, path: '/etc/passwd' },
			{ chat: CHAT, path: path.join(t.work, 'report.md') },
			{ chat: CHAT, path: '~/x' },
			{ chat: CHAT, path: 'work/a\0b' },
			{ chat: CHAT, path: 'x'.repeat(1025) },
			{ chat: CHAT, path: '' },
			{ chat: CHAT, path: 'work/../../../outside/secret.txt' },
			{ chat: CHAT, path: '..' },
			{ chat: CHAT, path: 'work//x' },
			{ chat: CHAT, path: 'work/./x' },
			{ chat: CHAT, path: 'work/' },
			{ chat: CHAT, path: 5 },
			{ chat: CHAT, path: null },
			{ chat: '../..', path: 'work/report.md' },
			{ chat: 'a/b', path: 'work/report.md' },
			{ chat: 'x'.repeat(81), path: 'work/report.md' },
			{ chat: `${CHAT}\n`, path: 'work/report.md' },
			{ chat: '', path: 'work/report.md' },
			{ chat: 7, path: 'work/report.md' },
			{ path: 'work/report.md' },
			{},
			null,
			undefined,
			'work/report.md'
		];

		for (const args of bad) assert.deepEqual(await t.reveal(args), { ok: false, error: REFUSED }, JSON.stringify(args));
		assert.deepEqual(t.calls.asked, []);
		assert.deepEqual(t.calls.shown, []);
	} finally {
		t.done();
	}
});

test('were the store fooled into answering outside the data folder, the re-check still refuses it', async () => {
	const t = setup();

	try {
		t.state.body = { path: path.join(t.outside, 'secret.txt'), kind: 'file', chatRoot: path.join(t.data, 'chats', CHAT) };
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/outside/secret.txt' }), { ok: false, error: REFUSED });
		assert.deepEqual(t.calls.shown, []);
	} finally {
		t.done();
	}
});

test('a store answer that is not an absolute, normal path inside the data folder is refused', async () => {
	const t = setup();

	try {
		for (const answer of ['work/report.md', '/etc/passwd', '', t.data, path.join(t.work, '..', '..', '..', '..', 'outside', 'secret.txt'), `${t.work}/../work/report.md`, `${t.work}/report.md/`, `${t.data}x/chats`, path.join(t.work, 'a\0b')]) {
			t.state.body = { path: answer, kind: 'file', chatRoot: path.join(t.data, 'chats', CHAT) };
			assert.equal((await t.reveal({ chat: CHAT, path: 'work/report.md' })).ok, false, answer);
		}

		for (const body of [null, {}, { path: 5 }, { path: ['x'] }, 'text']) {
			t.state.body = body;
			assert.equal((await t.reveal({ chat: CHAT, path: 'work/report.md' })).ok, false);
		}

		assert.deepEqual(t.calls.shown, []);
	} finally {
		t.done();
	}
});

test('a link anywhere on the answered path is refused: the file, a folder on the way, or a link out of the data folder', async () => {
	const t = setup();

	try {
		fs.symlinkSync(path.join(t.outside, 'secret.txt'), path.join(t.work, 'filelink'));
		fs.symlinkSync(t.outside, path.join(t.work, 'dirlink'));
		fs.symlinkSync(path.join(t.work, 'report.md'), path.join(t.work, 'insidelink'));

		for (const answer of [path.join(t.work, 'filelink'), path.join(t.work, 'dirlink'), path.join(t.work, 'dirlink', 'secret.txt'), path.join(t.work, 'insidelink')]) {
			t.state.body = { path: answer, kind: 'file', chatRoot: path.join(t.data, 'chats', CHAT) };
			assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/x' }), { ok: false, error: REFUSED }, answer);
		}

		assert.deepEqual(t.calls.shown, []);
	} finally {
		t.done();
	}
});

test('a data folder that is itself behind a link still works (the data folder is resolved too)', async () => {
	const t = setup();

	try {
		const front = path.join(t.base, 'front');

		fs.symlinkSync(t.data, front);

		const reveal = createReveal({ fetch: async () => ({ status: 200, ok: true, json: async () => ({ path: path.join(t.work, 'report.md'), chatRoot: path.join(t.data, 'chats', CHAT) }) }), storeUrl: 'http://s', token: () => 'tt', shell: { showItemInFolder: (p) => t.calls.shown.push(p) }, dataDir: front, fs });

		assert.deepEqual(await reveal({ chat: CHAT, path: 'work/report.md' }), { ok: true });
		assert.deepEqual(t.calls.shown, [path.join(t.work, 'report.md')]);
	} finally {
		t.done();
	}
});

test('the answer must sit under THIS chat\'s own folder: another chat\'s private files, and anything in the data folder outside a chat, are refused even from a fooled store', async () => {
	const t = setup();

	try {
		const other = '22222222-2222-4222-8222-222222222222';
		const otherDir = path.join(t.data, 'chats', other);

		fs.mkdirSync(otherDir, { recursive: true });
		fs.writeFileSync(path.join(otherDir, 'rules.md'), 'private');
		fs.writeFileSync(path.join(t.data, 'settings.json'), '{}');

		const own = path.join(t.data, 'chats', CHAT);
		const asks = [
			{ path: path.join(otherDir, 'rules.md'), chatRoot: own }, // honest root, answer in another chat
			{ path: path.join(otherDir, 'rules.md'), chatRoot: otherDir }, // the root is lied about too: it is not this chat's folder
			{ path: path.join(t.data, 'settings.json'), chatRoot: t.data }, // the data folder as the "chat" folder
			{ path: path.join(t.data, 'settings.json'), chatRoot: own }, // in the data folder, outside any chat
			{ path: path.join(own, 'rules.md'), chatRoot: t.outside }, // a root outside the data folder
			{ path: path.join(t.outside, 'not-there.txt'), chatRoot: own }, // a missing path outside the chat is refused, never "gone" (the unchecked answer is not probed)
			{ path: path.join(t.work, 'report.md') } // no root at all
		];

		for (const ask of asks) {
			t.state.body = { ...ask, kind: 'file' };
			assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: false, error: REFUSED }, JSON.stringify(ask));
		}

		assert.deepEqual(t.calls.shown, []);
		t.state.body = { path: path.join(t.work, 'report.md'), kind: 'file', chatRoot: own };
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: true });
	} finally {
		t.done();
	}
});

test('a run opened as a chat is revealed from its folder in jobs/<job>/runs/<run>, and only that run\'s', async () => {
	const t = setup();

	try {
		const run = path.join(t.data, 'chats', 'parent', 'jobs', 'j1', 'runs', 'r1');

		fs.mkdirSync(path.join(run, 'work'), { recursive: true });
		fs.writeFileSync(path.join(run, 'work', 'a.md'), 'x');
		t.state.body = { path: path.join(run, 'work', 'a.md'), kind: 'file', chatRoot: run };
		assert.deepEqual(await t.reveal({ chat: 'sched-j1-r1', path: 'work/a.md' }), { ok: true });
		assert.deepEqual(await t.reveal({ chat: 'sched-j1-r2', path: 'work/a.md' }), { ok: false, error: REFUSED });
	} finally {
		t.done();
	}
});

test('a file that went away between the store and Finder, and a 404 from the store, say so in plain words and reveal nothing', async () => {
	const t = setup();

	try {
		fs.rmSync(path.join(t.work, 'report.md'));
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: false, error: GONE });
		t.state.status = 404;
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: false, error: GONE });
		assert.deepEqual(t.calls.shown, []);
		assert.equal(GONE, 'That file is not there any more.');
	} finally {
		t.done();
	}
});

test('a 403, a 400, a 500, a store that is down, and no pairing token all refuse, and no error holds a path', async () => {
	const t = setup();

	try {
		for (const status of [403, 400, 500, 'boom']) {
			t.state.status = status;
			t.state.body = { path: path.join(t.work, 'report.md') };
			assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: false, error: REFUSED }, String(status));
		}

		t.state.status = 200;
		t.state.token = undefined;
		assert.deepEqual(await t.reveal({ chat: CHAT, path: 'work/report.md' }), { ok: false, error: REFUSED });
		assert.deepEqual(t.calls.shown, []);
		assert.ok(!REFUSED.includes('/') && !GONE.includes('/'));
	} finally {
		t.done();
	}
});

test('reveal.js never mentions the calls that open things, and calls the shell through its object', () => {
	const source = fs.readFileSync(path.join(__dirname, '../reveal.js'), 'utf8').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');

	assert.ok(!/openPath|openExternal|exec|spawn|child_process/.test(source));
	assert.ok(source.includes('shell.showItemInFolder('));
});

test('main.js wires the one handler behind fromChat, and the preload sends the chat id and a relative path only', () => {
	const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
	const preload = fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8');

	assert.ok(main.includes("ipcMain.handle('desktop:reveal', (event, args) => (fromChat(event) ? reveal(args) : { ok: false, error: 'not allowed' }));"));
	assert.ok(preload.includes("reveal: (chat, path) => ipcRenderer.invoke('desktop:reveal', { chat, path })"));
});
