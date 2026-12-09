'use strict';
// C-179: desktop/scripts/typecheck.sh once printed "0 known errors" (exit 0) when TypeScript was not installed,
// because `npx tsc` printed its own message, which holds no "error TS". A missing compiler must be a loud failure.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('typecheck.sh fails (exit 2, says so) when tsc is not installed instead of reporting 0 errors', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-tc-'));
	try {
		fs.mkdirSync(path.join(dir, 'scripts'));
		fs.copyFileSync(path.resolve(__dirname, '../scripts/typecheck.sh'), path.join(dir, 'scripts', 'typecheck.sh'));
		fs.writeFileSync(path.join(dir, 'typecheck-baseline.txt'), '');
		fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}');
		const run = spawnSync('bash', [path.join(dir, 'scripts', 'typecheck.sh')], { encoding: 'utf8', cwd: dir });
		assert.equal(run.status, 2, `${run.stdout}${run.stderr}`);
		assert.match(run.stderr, /TypeScript is not installed/);
		assert.doesNotMatch(run.stdout, /known errors/);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
