// C-155: the computer-control helper is "Margin Computer" everywhere. No file may still say the old name, and the
// helper builds under the new bundle name and identity (into a throwaway dir, never the owner's ~/.margin).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const OLD = new RegExp(['Llama', 'Computer'].join('') + '|' + ['LLAMA', 'COMPUTER'].join('_') + '|' + ['llama', 'computer'].join('-') + '|' + ['llama', 'ui'].join('') + '\\.computer', 'i');

test('no tracked file still uses the old helper name', () => {
	const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64e6 }).split('\n').filter(Boolean);
	const hits = [];

	for (const f of files) {
		if (f.endsWith('margin-computer-name.test.js') || /node_modules|package-lock|\.(png|jpg|ico|woff2?|pdf)$/.test(f)) continue;
		let text;

		try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
		text.split('\n').forEach((l, i) => { if (OLD.test(l)) hits.push(`${f}:${i + 1}`); });
	}
	assert.deepStrictEqual(hits, []);
});

test('the setup dialog names Margin Computer and tells how to remove the old entry', () => {
	const src = fs.readFileSync(path.join(__dirname, '..', 'computer', 'controller.js'), 'utf8');

	assert.match(src, /Margin Computer/);
	assert.match(src, /Cmd\+Shift\+G/);
	assert.match(src, /minus/);
});

test('build.sh builds Margin.app with the new identity into the given dir', { skip: process.platform !== 'darwin' || spawnSync('which', ['swiftc']).status !== 0 }, () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-name-'));
	const out = execFileSync('bash', [path.join(__dirname, '..', 'computer', 'helper', 'build.sh')], { env: { ...process.env, MARGIN_COMPUTER_DIR: dir }, encoding: 'utf8', timeout: 300_000 }).trim();

	assert.strictEqual(out, path.join(dir, 'Margin.app'));
	assert.ok(fs.existsSync(path.join(out, 'Contents/MacOS/MarginComputer')));
	const plist = fs.readFileSync(path.join(out, 'Contents/Info.plist'), 'utf8');

	assert.match(plist, /app\.margin\.computer/);
	assert.match(plist, /<key>CFBundleName<\/key><string>Margin<\/string>/);
	assert.match(plist, /<key>CFBundleIdentifier<\/key><string>app\.margin\.computer<\/string>/);
	fs.rmSync(dir, { recursive: true, force: true });
});
