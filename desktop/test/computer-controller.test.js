// The decisions of computer control, with a fake helper standing in for macOS: who is asked, who is refused, what is
// logged, what reaches the helper at all. (The real helper and the real permissions are checked elsewhere.)
const Module = require('node:module');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.MARGIN_COMPUTER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
process.env.LLAMA_STORE_URL = 'http://127.0.0.1:9'; // nothing listens: audit posts fail quietly
const fakeElectron = {
	BrowserWindow: class { constructor() { this.destroyed = false; } setAlwaysOnTop() {} setIgnoreMouseEvents() {} setContentProtection() {} setVisibleOnAllWorkspaces() {} loadFile() {} once() {} isDestroyed() { return this.destroyed; } destroy() { this.destroyed = true; } showInactive() {} },
	Notification: class { static isSupported() { return false; } },
	app: { dock: null },
	dialog: {},
	globalShortcut: { isRegistered: () => false, register() {}, unregister() {} },
	screen: { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 100, height: 100 } }) },
	shell: {}
};
const real = Module._load;

Module._load = function (request, ...rest) {
	return request === 'electron' ? fakeElectron : real.call(this, request, ...rest);
};
const { createComputerController } = require('../computer/controller');

Module._load = real;

function setup({ accessibility = true, idle = null } = {}) {
	const calls = [];
	const killed = { n: 0 };
	let probeAnswer = { found: true, pid: 11, bundleId: 'com.microsoft.Word', title: 'Bold' };
	const helper = {
		request: async (cmd, args) => {
			calls.push({ cmd, args });
			if (cmd === 'status') return { ok: true, accessibility, screenRecording: true, personIdleSeconds: typeof idle === 'function' ? idle() : idle };
			if (cmd === 'apps') return { ok: true, apps: [{ name: 'Word', bundleId: 'com.microsoft.Word', pid: 11, frontmost: true }, { name: 'Notes', bundleId: 'com.apple.Notes', pid: 12, frontmost: false }, { name: 'Terminal', bundleId: 'com.apple.Terminal', pid: 13, frontmost: false }] };
			if (cmd === 'snapshot') return { ok: true, items: ['[1] Button "Bold"', '[2] Button "Delete"', '[3] TextArea ""'], titles: ['Bold', 'Delete', ''] };
			if (cmd === 'probe') return { ok: true, ...probeAnswer };
			if (cmd === 'screenshot') return { ok: true, png: 'AA', windowX: 100, windowY: 50, scale: 2 };
			if (cmd === 'open') return { ok: true, bundleId: args.bundleId || 'com.microsoft.Word', name: 'Word', pid: 11 };

			return { ok: true };
		},
		start: async () => {},
		stop: async () => {},
		kill: async () => { killed.n++; }
	};
	const c = createComputerController({ helper });
	const asked = [];
	let answer = { allow: true, always: false };

	c.setConfirm(async (r) => (asked.push(r), answer));

	return { c, calls, asked, killed, probe: (a) => (probeAnswer = a), answer: (a) => (answer = a), acted: () => calls.filter((x) => !['status', 'apps'].includes(x.cmd)) };
}

test('a new app asks once; the second action in it does not ask again', async () => {
	const t = setup();

	assert.equal((await t.c.run('snapshot', { app: 'Word' })).ok, true);
	assert.equal(t.asked.length, 1);
	assert.match(t.asked[0].reason, /Let the model use Word/);
	await t.c.run('snapshot', { app: 'Word' });
	assert.equal(t.asked.length, 1);
});

test('a refusal means the helper is never called', async () => {
	const t = setup();

	t.answer({ allow: false });
	const r = await t.c.run('snapshot', { app: 'Word' });

	assert.equal(r.ok, false);
	assert.match(r.error, /did not allow/);
	assert.equal(t.acted().length, 0);
});

test('apps on the never-list are refused without asking and without reaching the helper', async () => {
	const t = setup();
	const r = await t.c.run('snapshot', { app: 'Terminal' });

	assert.equal(r.ok, false);
	assert.match(r.error, /may not operate/);
	assert.equal(t.asked.length, 0);
	assert.equal(t.acted().length, 0);
	assert.match((await t.c.run('open', { app: 'System Settings' })).error, /may not operate/);
});

test('typing always asks and shows the text; risky keys and risky buttons ask even in an allowed app', async () => {
	const t = setup();

	await t.c.run('snapshot', { app: 'Word' }); // allowed now
	t.asked.length = 0;
	await t.c.run('type', { app: 'Word', text: 'Dear Sir' });
	assert.match(t.asked[0].reason, /Type into Word:\n"Dear Sir"/);
	await t.c.run('press', { app: 'Word', keys: 'cmd+c' });
	assert.equal(t.asked.length, 1, 'copy is harmless');
	await t.c.run('press', { app: 'Word', keys: 'cmd+q' });
	assert.match(t.asked[1].reason, /Press cmd\+q/);
	await t.c.run('click', { app: 'Word', ref: 1 });
	assert.equal(t.asked.length, 2, 'Bold is harmless');
	await t.c.run('click', { app: 'Word', ref: 2 });
	assert.match(t.asked[2].reason, /Click "Delete"/);
});

test('a denied typing request types nothing', async () => {
	const t = setup();

	await t.c.run('snapshot', { app: 'Word' });
	t.answer({ allow: false });
	const r = await t.c.run('type', { app: 'Word', text: 'secret plan' });

	assert.equal(r.ok, false);
	assert.equal(t.acted().filter((x) => x.cmd === 'type').length, 0);
});

test('"always allow" is remembered in a private file and later chats start with it', async () => {
	const t = setup();

	t.answer({ allow: true, always: true });
	await t.c.run('snapshot', { app: 'Notes' });
	const file = path.join(process.env.MARGIN_COMPUTER_DIR, 'computer.json');

	assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).allowedApps, ['com.apple.Notes']);
	assert.equal(fs.statSync(file).mode & 0o777, 0o600);
	const later = setup();

	await later.c.run('snapshot', { app: 'Notes' });
	assert.equal(later.asked.length, 0);
	fs.rmSync(file);
});

test('the model is stepped back while the person uses the mouse or keyboard, but may look', async () => {
	const t = setup({ idle: 0.4 });

	await t.c.run('snapshot', { app: 'Word' });
	const r = await t.c.run('click', { app: 'Word', ref: 1 });

	assert.equal(r.ok, false);
	assert.match(r.error, /using the mouse or keyboard/);
	assert.equal(t.acted().filter((x) => x.cmd === 'click').length, 0);
	assert.equal(t.acted().filter((x) => x.cmd === 'snapshot').length, 1);
});

test('without Accessibility permission nothing is asked and nothing is done', async () => {
	const t = setup({ accessibility: false });
	const r = await t.c.run('snapshot', { app: 'Word' });

	assert.equal(r.ok, false);
	assert.match(r.error, /Accessibility permission/);
	assert.equal(t.asked.length, 0);
	assert.equal(t.acted().length, 0);
});

test('Stop ends everything until the person allows it again, and forgets what was allowed for now', async () => {
	const t = setup();

	await t.c.run('snapshot', { app: 'Word' });
	t.c.stop('test');
	const r = await t.c.run('snapshot', { app: 'Word' });

	assert.equal(r.ok, false);
	assert.match(r.error, /stopped computer control/);
	t.c.allowAgain();
	t.asked.length = 0;
	await t.c.run('snapshot', { app: 'Word' });
	assert.equal(t.asked.length, 1, 'asked again after Stop');
});

test('a click by pixel in a screenshot lands on the right point of the screen, and needs a screenshot first', async () => {
	const t = setup();

	await t.c.run('snapshot', { app: 'Word' });
	assert.match((await t.c.run('click', { app: 'Word', x: 10, y: 10 })).error, /screenshot first/);
	await t.c.run('screenshot', { app: 'Word' }); // the fake window sits at (100, 50) and was shrunk by 2
	await t.c.run('click', { app: 'Word', x: 640, y: 400 });
	const click = t.calls.filter((x) => x.cmd === 'click').pop();

	assert.deepEqual({ x: click.args.x, y: click.args.y, pid: click.args.pid }, { x: 420, y: 250, pid: 11 });
});

test('a click by position asks about the button that is really there, and refuses a point owned by another app', async () => {
	const t = setup();

	await t.c.run('snapshot', { app: 'Word' });
	await t.c.run('screenshot', { app: 'Word' });
	t.asked.length = 0;
	t.probe({ found: true, pid: 11, bundleId: 'com.microsoft.Word', title: 'Send' });
	await t.c.run('click', { app: 'Word', x: 10, y: 10 });
	assert.match(t.asked[0].reason, /Click "Send"/, 'a button named Send asks even when clicked by position');
	t.asked.length = 0;
	t.probe({ found: true, pid: 99, bundleId: 'com.apple.systempreferences', title: 'Allow' });
	const r = await t.c.run('click', { app: 'Word', x: 10, y: 10 });

	assert.equal(r.ok, false);
	assert.match(r.error, /belongs to another app/);
	assert.equal(t.calls.filter((x) => x.cmd === 'click').length, 1, 'only the first click was sent');
	assert.equal(t.asked.length, 0);
});

test('approving with the mouse does not make the action fail: the model waits for the person to be idle', async () => {
	let checks = 0;
	// the person just clicked Allow: "active" for the first checks, then idle
	const t = setup({ idle: () => (++checks < 3 ? 0.3 : null) });

	await t.c.run('snapshot', { app: 'Word' }); // allowed now (a look is not input, so no idle check)
	checks = 0;
	const r = await t.c.run('type', { app: 'Word', text: 'hi' }); // asks, then waits for the idle person

	assert.equal(r.ok, true, JSON.stringify(r));
	assert.equal(t.calls.filter((x) => x.cmd === 'type').length, 1);
	assert.ok(checks >= 3, 'it checked again instead of refusing at once');
});

test('Stop kills the helper at once, and a Stop between the person\'s yes and the act wins', async () => {
	const t = setup();

	t.c.stop('test');
	assert.equal(t.killed.n, 1, 'the helper process itself is killed, so typing in progress ends');
	t.c.allowAgain();
	await t.c.run('snapshot', { app: 'Word' });
	t.c.setConfirm(async (r) => (t.asked.push(r), t.c.stop('pressed while the sheet was open'), { allow: true }));
	const r = await t.c.run('type', { app: 'Word', text: 'hello' });

	assert.equal(r.ok, false);
	assert.equal(t.calls.filter((x) => x.cmd === 'type').length, 0, 'nothing was typed after Stop');
});


test('the Computer menu is told when computer control is stopped and when it is allowed again, once each', () => {
	const changes = [];
	const c = createComputerController({ helper: { request: async () => ({ ok: true }), start: async () => {}, stop: async () => {}, kill: async () => {} }, onStateChange: (isStopped) => changes.push(isStopped) });

	c.allowAgain(); // already allowed: nothing to announce
	c.stop('test');
	c.stop('test'); // pressing Stop twice announces once
	assert.equal(c.isStopped(), true);
	c.allowAgain();
	c.allowAgain();

	assert.deepEqual(changes, [true, false]);
	assert.equal(c.isStopped(), false);
});
