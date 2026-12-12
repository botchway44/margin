'use strict';
// C-90 step 6, plan section 7: stage-release.sh ad-hoc signs EVERY Mach-O file under runtime/ (libraries first), because arm64 code
// with no signature at all is killed by the kernel. This runs the real script and the real codesign on a small made-up runtime folder.
// macOS only (codesign); the release build runs on a Mac.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'sign-runtime.sh');
const mac = process.platform === 'darwin' && fs.existsSync('/usr/bin/codesign');
const hasCc = mac && spawnSync('cc', ['--version']).status === 0;
const opts = { skip: mac ? false : 'needs macOS codesign' };
const valid = (file) => spawnSync('codesign', ['--verify', '--strict', file]).status === 0;

/** A runtime-shaped folder: an unsigned program, an unsigned library (needs cc), a script, a text file and a link. */
function makeRuntime() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-runtime-'));
	const bin = path.join(dir, 'llama');

	fs.mkdirSync(bin);
	fs.copyFileSync('/bin/ls', path.join(bin, 'aa-server'));
	spawnSync('codesign', ['--remove-signature', path.join(bin, 'aa-server')]);
	fs.writeFileSync(path.join(bin, 'run-me.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'notes.txt'), 'not a program\n');
	if (hasCc) {
		const c = path.join(dir, 'x.c');

		fs.writeFileSync(c, 'int answer(void){return 42;}\n');
		execFileSync('cc', ['-dynamiclib', '-o', path.join(bin, 'libx.dylib'), c, '-Wl,-install_name,@loader_path/libx.dylib']);
		spawnSync('codesign', ['--remove-signature', path.join(bin, 'libx.dylib')]);
		fs.symlinkSync('libx.dylib', path.join(bin, 'libx.1.dylib'));
	}

	return dir;
}

test('the script exists, is executable and says why it signs', opts, () => {
	assert.ok(fs.statSync(SCRIPT).mode & 0o111, 'scripts/sign-runtime.sh is executable');
	assert.match(fs.readFileSync(SCRIPT, 'utf8'), /ad-hoc|codesign --force --sign -/);
});

test('every Mach-O gets a valid signature, libraries before programs; scripts, text and links are left alone', opts, () => {
	const dir = makeRuntime();

	try {
		assert.equal(valid(path.join(dir, 'llama/aa-server')), false, 'it starts without a valid signature');
		const out = execFileSync('bash', [SCRIPT, dir]).toString();

		assert.ok(valid(path.join(dir, 'llama/aa-server')));
		if (hasCc) {
			assert.ok(valid(path.join(dir, 'llama/libx.dylib')));
			assert.ok(out.indexOf('libx.dylib') < out.indexOf('aa-server'), `libraries first:\n${out}`);
		}
		assert.doesNotMatch(out, /run-me\.sh|notes\.txt|libx\.1\.dylib/);
		assert.match(out, new RegExp(`signed ${hasCc ? 2 : 1} Mach-O files?`));
		assert.equal(fs.readFileSync(path.join(dir, 'llama/notes.txt'), 'utf8'), 'not a program\n');
	} finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a Mach-O that cannot be signed stops the script (a build with an unsigned program must not ship)', opts, () => {
	const dir = makeRuntime();

	try {
		// a header that `file` calls an arm64 Mach-O but whose load commands are nonsense: codesign refuses it
		const header = Buffer.alloc(240);

		[0xfeedfacf, 0x0100000c, 0, 2, 1, 4000, 0, 0, 0x7fffffff].forEach((word, i) => header.writeUInt32LE(word, i * 4));
		fs.writeFileSync(path.join(dir, 'llama/broken'), header);
		const r = spawnSync('bash', [SCRIPT, dir]);

		assert.notEqual(r.status, 0);
	} finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a failed codesign on a real program stops the script: a read-only folder (review fix 2)', { skip: mac && process.getuid() !== 0 ? false : 'needs macOS and a non-root user' }, () => {
	const dir = makeRuntime();
	const bin = path.join(dir, 'llama');

	try {
		fs.chmodSync(path.join(bin, 'aa-server'), 0o555);
		fs.chmodSync(bin, 0o555); // codesign cannot write beside the file, so it fails
		const r = spawnSync('bash', [SCRIPT, dir]);

		assert.notEqual(r.status, 0, `exit ${r.status}\n${r.stdout}${r.stderr}`);
		assert.match(r.stderr.toString(), /codesign failed on llama\/(libx\.dylib|aa-server)/);
		assert.doesNotMatch(r.stdout.toString(), /^signed /m);
	} finally { fs.chmodSync(bin, 0o755); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an empty or missing runtime folder is an error, not a quiet success', opts, () => {
	assert.notEqual(spawnSync('bash', [SCRIPT, '/nonexistent-runtime-dir']).status, 0);
	const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-empty-'));

	try { assert.notEqual(spawnSync('bash', [SCRIPT, empty]).status, 0); } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});

test('stage-release.sh signs the runtime right after staging it, and only when there is one (--no-runtime skips both)', () => {
	const text = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'stage-release.sh'), 'utf8');

	assert.match(text, /if \[ "\$RUNTIME" = 1 \]; then\n\tbash "\$HERE\/scripts\/stage-runtime\.sh" "\$OUT\/runtime"\n\tbash "\$HERE\/scripts\/sign-runtime\.sh" "\$OUT\/runtime"\nfi/);
	assert.match(text, /would sign every Mach-O/, 'the dry run says so too');
});
