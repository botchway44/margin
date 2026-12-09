const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { buildLink, parseLink, linkFromArgv } = require('../deeplink');
const { createNotifier, openFromNotification } = require('../notify');
const { readArgs } = require('../notify-helper');
const { folderFromArgv } = require('../lib');

function fakeWindow({ minimized = false } = {}) {
	const calls = [];
	const win = {
		calls,
		isDestroyed: () => false,
		isMinimized: () => minimized,
		restore: () => calls.push('restore'),
		show: () => calls.push('show'),
		focus: () => calls.push('focus'),
		webContents: { isLoading: () => false, executeJavaScript: async (code) => { calls.push(code); } }
	};
	return win;
}

class FakeNotification extends EventEmitter {
	static made = [];
	static isSupported() { return true; }
	constructor(options) { super(); this.options = options; FakeNotification.made.push(this); }
	show() { this.emit('show'); }
}

test('a link carries only plain ids, and becomes the page route', () => {
	const link = buildLink({ id: 'u-aabbccdd', job: 'j-1', run: '1796754000000' });
	assert.equal(link, 'margin://open?update=u-aabbccdd&job=j-1&run=1796754000000');
	assert.equal(parseLink(link), '#/open/u-aabbccdd/j-1/1796754000000/-');
	assert.equal(buildLink({ job: 'a b&c=d', run: '../x' }), 'margin://open');
	assert.equal(parseLink('margin://open?task=t-ab12&evil=1'), '#/open/-/-/-/t-ab12');
});

test('only our links are accepted', () => {
	for (const bad of ['https://example.com', 'margin://delete?job=j-1', 'file:///etc/passwd', 'margin:open', '', null, undefined]) assert.equal(parseLink(bad), null, String(bad));
	assert.equal(parseLink('margin://open'), '#/home');
});

test('a link in the command line is found, and is never mistaken for a folder', () => {
	const argv = ['/Applications/Margin.app/Contents/MacOS/Margin', 'margin://open?job=j-1'];
	assert.equal(linkFromArgv(argv), 'margin://open?job=j-1');
	assert.equal(linkFromArgv(['x', 'margin://delete']), null);
	assert.equal(folderFromArgv(argv, '/tmp'), null);
});

test('clicking a notification restores a minimised window, shows it, focuses it and goes to the item', async () => {
	const win = fakeWindow({ minimized: true });
	const { notify, shown } = createNotifier({ Notification: FakeNotification, app: {}, parent: () => win });
	const record = notify({ title: 'Ready for your review: Draft a decline', body: 'Tasks: x', link: buildLink({ id: 'u-aabbccdd', job: 'task', task: 't-ab12' }) });
	assert.equal(record.shown, true);
	FakeNotification.made.at(-1).emit('click');
	await new Promise((r) => setTimeout(r, 10));
	assert.deepEqual(win.calls.slice(0, 3), ['restore', 'show', 'focus']);
	assert.match(win.calls[3], /location\.hash = "#\/open\/u-aabbccdd\/task\/-\/t-ab12"/);
	assert.equal(shown.length, 1);
});

test('the Show button of a banner (the action event, not click) does the same', async () => {
	const win = fakeWindow();
	const { notify } = createNotifier({ Notification: FakeNotification, app: {}, parent: () => win });
	notify({ title: 't', link: 'margin://open?job=j-1' });
	assert.deepEqual(FakeNotification.made.at(-1).options.actions, [{ type: 'button', text: 'Show' }]);
	FakeNotification.made.at(-1).emit('action', {}, 0);
	await new Promise((r) => setTimeout(r, 10));
	assert.match(win.calls.at(-1), /#\/open\/-\/j-1\/-\/-/);
});

test('a click with no window does nothing and does not throw; a notification without a link only brings the window forward', async () => {
	assert.equal(await openFromNotification({ parent: () => null, link: 'margin://open?job=j-1' }), false);
	const win = fakeWindow();
	assert.equal(await openFromNotification({ parent: () => win }), true);
	assert.deepEqual(win.calls, ['show', 'focus']);
});

test('an urgent notification bounces the Dock, and nothing else does', () => {
	const bounces = [];
	const { notify } = createNotifier({ Notification: FakeNotification, app: { dock: { bounce: (kind) => bounces.push(kind) } }, parent: () => null });
	notify({ title: 'quiet' });
	if (process.platform === 'darwin') {
		notify({ title: 'loud', bounce: true });
		assert.deepEqual(bounces, ['informational']);
	}
});

test('the closed-app helper reads its arguments and drops a link that is not ours', () => {
	assert.deepEqual(readArgs(['x', '--notify-only', '--title', 'Ready', '--body', 'b', '--link', 'margin://open?job=j-1']), { title: 'Ready', body: 'b', link: 'margin://open?job=j-1' });
	assert.equal(readArgs(['--link', 'https://evil.example']).link, '');
});

test('no code outside notify.js makes a notification or bounces the Dock by itself', () => {
	const fs = require('node:fs');
	const path = require('node:path');
	const root = path.join(__dirname, '..');
	const files = ['main.js', 'schedule/controller.js', 'browser/controller.js', 'computer/controller.js', 'google/controller.js', 'services/controller.js'];
	for (const file of files) {
		const text = fs.readFileSync(path.join(root, file), 'utf8');
		assert.doesNotMatch(text, /new Notification\(/, `${file} builds its own Notification`);
		assert.doesNotMatch(text, /dock\.bounce\(/, `${file} bounces the Dock by itself`);
	}
});
