const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..', '..');
const script = path.join(repo, 'desktop', 'scripts', 'stage-release.sh');
const NOTICES = ['LICENSE', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md'];

test('the notice files exist at the repository root', () => {
	for (const f of NOTICES) assert.ok(fs.existsSync(path.join(repo, f)), f);
	const third = fs.readFileSync(path.join(repo, 'THIRD_PARTY_NOTICES.md'), 'utf8');
	for (const name of ['llama.cpp', 'Electron', 'Svelte', 'Phosphor', 'SearXNG', 'Phoenix']) assert.ok(third.includes(name), name);
});

test('stage-release.sh stages the license and notice files for the packaged app', () => {
	// Run the real script against a minimal copy of the tree, so no UI build is needed.
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-stage-'));
	try {
		const put = (rel, body = 'x') => {
			fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
			fs.writeFileSync(path.join(root, rel), body);
		};
		for (const f of ['run.sh', 'scripts/memory.sh', 'scripts/logs.py', 'store/pyproject.toml', 'store/uv.lock', 'store/src/a.py', 'browser/b.py', 'docs/d.md', 'templates/board/t/prompt.md', 'ui/LICENSE.llama.cpp', 'ui/apps/chat/dist/index.html']) put(f);
		for (const f of NOTICES) put(f, `copy of ${f}`);
		fs.mkdirSync(path.join(root, 'desktop', 'scripts'), { recursive: true });
		fs.copyFileSync(script, path.join(root, 'desktop', 'scripts', 'stage-release.sh'));
		const r = spawnSync('bash', [path.join(root, 'desktop', 'scripts', 'stage-release.sh'), '--no-runtime'], { encoding: 'utf8' });
		assert.equal(r.status, 0, r.stderr);
		const out = path.join(root, 'desktop', 'build', 'stage', 'margin');
		for (const f of NOTICES) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), `copy of ${f}`, `${f} staged`);
		assert.ok(fs.existsSync(path.join(out, 'ui', 'LICENSE.llama.cpp')));
		// and it refuses to stage without the third-party notices
		fs.rmSync(path.join(root, 'THIRD_PARTY_NOTICES.md'));
		const bad = spawnSync('bash', [path.join(root, 'desktop', 'scripts', 'stage-release.sh'), '--no-runtime'], { encoding: 'utf8' });
		assert.notEqual(bad.status, 0);
		assert.match(bad.stderr, /THIRD_PARTY_NOTICES\.md/);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
