// C-314: a Margin bundle must carry Margin's own id and icon, and the dev wrapper must NOT share the released app's id (macOS keeps the
// notification icon per bundle id, so a shared id kept showing Electron's atom).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MAKE_APP = path.resolve(__dirname, '../scripts/make-app.sh');
const plist = (dir, key) => spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, path.join(dir, 'Contents/Info.plist')], { encoding: 'utf8' }).stdout.trim();
const darwin = process.platform === 'darwin';

function fakeElectron(root) {
	const app = path.join(root, 'Electron.app');

	fs.mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true });
	fs.mkdirSync(path.join(app, 'Contents/Resources'), { recursive: true });
	fs.writeFileSync(path.join(app, 'Contents/MacOS/Electron'), '#!/bin/sh\n');
	fs.writeFileSync(path.join(app, 'Contents/Resources/electron.icns'), 'atom');
	fs.writeFileSync(path.join(app, 'Contents/Info.plist'), '<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>Electron</string><key>CFBundleIdentifier</key><string>com.github.Electron</string><key>CFBundleExecutable</key><string>Electron</string><key>CFBundleIconFile</key><string>electron.icns</string></dict></plist>');

	return app;
}

function makeDev(c, env = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-mkapp-'));

	c.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const out = path.join(root, 'out/Margin.app');
	const r = spawnSync('bash', [MAKE_APP], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, MARGIN_ELECTRON_APP: fakeElectron(root), MARGIN_APP_OUT: out, ...env } });

	assert.equal(r.status, 0, r.stderr);

	return out;
}

test('the dev wrapper has Margin name, its own dev bundle id (not the released app id) and Margin.icns instead of the atom', { skip: !darwin }, (c) => {
	const out = makeDev(c);

	assert.equal(plist(out, 'CFBundleIdentifier'), 'app.margin.desktop.dev');
	assert.notEqual(plist(out, 'CFBundleIdentifier'), 'app.margin.desktop');
	assert.equal(plist(out, 'CFBundleName'), 'Margin');
	assert.equal(plist(out, 'CFBundleIconFile'), 'Margin');
	assert.ok(fs.statSync(path.join(out, 'Contents/Resources/Margin.icns')).size > 1000, 'the Margin icns is in the bundle');
	assert.ok(!fs.existsSync(path.join(out, 'Contents/Resources/electron.icns')), "Electron's atom icon is removed");
	assert.ok(fs.existsSync(path.join(out, 'Contents/MacOS/Margin')));
});

test('MARGIN_DEV_BUNDLE_ID overrides the id', { skip: !darwin }, (c) => {
	assert.equal(plist(makeDev(c, { MARGIN_DEV_BUNDLE_ID: 'app.margin.desktop.test' }), 'CFBundleIdentifier'), 'app.margin.desktop.test');
});

test('identityProblems: the released app passes; a wrong id, a missing key or a missing icns each fail', { skip: !darwin }, async (c) => {
	const { identityProblems } = await import('../scripts/bundle-identity.mjs');
	const out = makeDev(c, { MARGIN_DEV_BUNDLE_ID: 'app.margin.desktop' });

	assert.deepEqual(identityProblems(out, 'app.margin.desktop'), []);
	assert.match(identityProblems(out, 'app.margin.other').join(' '), /app\.margin\.other/);
	fs.rmSync(path.join(out, 'Contents/Resources/Margin.icns'));
	assert.match(identityProblems(out, 'app.margin.desktop').join(' '), /Margin\.icns/);
	assert.match(identityProblems(path.join(out, 'nope'), 'app.margin.desktop').join(' '), /Info\.plist/);
});
