const test = require('node:test');
const assert = require('node:assert/strict');
const { RateLimiter, appDenied, approvalReason, dangerousKeys, parseKeys, riskyElement, showText, toScreenPoint } = require('../computer/policy');

test('apps the model may never operate are refused, including password managers', () => {
	for (const id of ['com.apple.Terminal', 'com.apple.systempreferences', 'com.github.Electron', 'com.llamaui.computer', 'com.1password.1password', 'com.agilebits.onepassword7', 'com.apple.keychainaccess', '']) assert.equal(appDenied(id), true, id);
	for (const id of ['com.microsoft.Word', 'com.apple.TextEdit', 'com.apple.finder']) assert.equal(appDenied(id), false, id);
});

test('key combinations parse in any order and spelling', () => {
	assert.deepEqual(parseKeys('Cmd+Shift+4'), { key: '4', mods: ['cmd', 'shift'] });
	assert.deepEqual(parseKeys('shift+command+4'), { key: '4', mods: ['cmd', 'shift'] });
	assert.deepEqual(parseKeys('Return'), { key: 'enter', mods: [] });
	assert.deepEqual(parseKeys('option+Backspace'), { key: 'delete', mods: ['alt'] });
	assert.equal(parseKeys('a+b'), null);
	assert.equal(parseKeys('cmd'), null);
	assert.equal(parseKeys(''), null);
});

test('quit, close, save, delete and screenshots are dangerous key combinations; copy and plain letters are not', () => {
	for (const k of ['cmd+q', 'cmd+w', 'cmd+s', 'cmd+delete', 'cmd+shift+delete', 'cmd+alt+escape', 'cmd+shift+4']) assert.equal(dangerousKeys(parseKeys(k)), true, k);
	for (const k of ['cmd+c', 'cmd+v', 'cmd+a', 'a', 'tab', 'cmd+z', 'cmd+shift+z', 'up', 'alt+left']) assert.equal(dangerousKeys(parseKeys(k)), false, k);
	// Return sends or confirms; and any Command/Control shortcut nobody listed as safe asks, so gaps fail closed
	for (const k of ['enter', 'return', 'cmd+shift+d', 'ctrl+cmd+q', 'cmd+r', 'cmd+k', 'ctrl+c', 'cmd+shift+n']) assert.equal(dangerousKeys(parseKeys(k)), true, k);
});

test('buttons that send, delete or save need a yes', () => {
	for (const t of ['Send', 'Delete', 'Move to Trash', 'Empty Trash', 'Save As…', 'Buy now', 'Sign Out', 'Replace All']) assert.equal(riskyElement(t), true, t);
	for (const t of ['Bold', 'Cancel', 'Font Size', 'New Document', '']) assert.equal(riskyElement(t), false, t);
});

test('approval: a new app asks once, typing always asks, a dangerous key asks even for an allowed app', () => {
	const state = { allowed: new Set(['com.microsoft.Word']) };
	const word = { bundleId: 'com.microsoft.Word', appName: 'Word' };

	assert.equal(approvalReason('snapshot', word, state), null);
	assert.equal(approvalReason('click', { ...word, elementTitle: 'Bold' }, state), null);
	assert.match(approvalReason('click', { ...word, elementTitle: 'Delete' }, state), /Click "Delete"/);
	assert.match(approvalReason('type', { ...word, text: 'hello' }, state), /Type into Word:\n"hello"/);
	assert.match(approvalReason('press', { ...word, keys: 'cmd+q' }, state), /Press cmd\+q/);
	assert.equal(approvalReason('press', { ...word, keys: 'cmd+c' }, state), null);
	assert.match(approvalReason('snapshot', { bundleId: 'com.apple.Notes', appName: 'Notes' }, state), /Let the model use Notes/);
	assert.match(approvalReason('screenshot', { ...word, fullScreen: true }, state), /whole screen/);
});

test('the rate limiter keeps a gap, caps a minute, and asks for a check-in after a long run', () => {
	let t = 1000;
	const limiter = new RateLimiter({ perMinute: 3, minGapMs: 300, checkInAfter: 100, now: () => t });

	assert.deepEqual(limiter.next(), { wait: 0 });
	t += 100;
	assert.equal(limiter.next().wait, 200);
	t += 600;
	assert.equal(limiter.next().wait, 0);
	assert.match(limiter.next().refuse, /slow down/);
	t += 61_000;
	assert.ok('wait' in limiter.next());

	const long = new RateLimiter({ perMinute: 1000, minGapMs: 0, checkInAfter: 2, now: () => t });
	long.next(); long.next();
	assert.deepEqual(long.next(), { checkIn: true });
	long.checkedIn();
	assert.ok('wait' in long.next());
});

test('a point in a shrunk screenshot maps back to the screen', () => {
	assert.deepEqual(toScreenPoint(640, 400, { windowX: 100, windowY: 50, scale: 2 }), { x: 420, y: 250 });
	assert.deepEqual(toScreenPoint(0, 0, { windowX: 10, windowY: 20, scale: 1.6 }), { x: 10, y: 20 });
});

test('the typing prompt shows ALL the text, with line breaks and invisible characters made visible', () => {
	const state = { allowed: new Set(['com.microsoft.Word']) };
	const long = 'x'.repeat(1500);
	const reason = approvalReason('type', { appName: 'Word', bundleId: 'com.microsoft.Word', text: `${long}\nrm -rf ~\u202eevil` }, state);

	assert.ok(reason.includes(long), 'the whole text is shown, not a 120-character start');
	assert.match(reason, /1 line break: each one acts like pressing Return/);
	assert.ok(reason.includes('⏎'));
	assert.ok(reason.includes('‹U+202E›'), 'a right-to-left override is made visible');
	assert.equal(showText('a\tb'), 'a⇥b');
});

test('editors with a terminal built in and password managers by prefix are on the never-list', () => {
	for (const id of ['com.microsoft.VSCode', 'com.apple.dt.Xcode', 'com.jetbrains.intellij', 'com.1password.1password7', 'com.todesktop.230313mzl4w4u92']) assert.equal(appDenied(id), true, id);
});
