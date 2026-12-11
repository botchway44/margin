const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { withEnvLock } = require('../services/controller');

const CONTROLLER = path.resolve(__dirname, '../services/controller.js');
const CHILD = `
const { createServicesController } = require(${JSON.stringify(CONTROLLER)});
const c = createServicesController({ runSh: '/nonexistent', logDir: process.argv[1], uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile: process.argv[2], docker: '/nonexistent' });
c.run('config-set', { config: { SUMMARY_IDLE: '101' } }).then((r) => process.exit(r.ok ? 0 : 2));
`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'envlock-'));

test('a fresh lock taken during the stale-check gap is not broken (no double hold)', async () => {
	const dir = tmpDir();
	const file = path.join(dir, 'server.env');
	const lock = `${file}.lock`;

	fs.writeFileSync(lock, '999999\n');
	const old = new Date(Date.now() - 100_000);

	fs.utimesSync(lock, old, old); // stale: old
	const child = spawn(process.execPath, ['-e', CHILD, dir, file], { env: { ...process.env, MARGIN_TEST: '1', MARGIN_TEST_LOCK_GAP_MS: '800' }, stdio: 'ignore' });
	const exited = new Promise((resolve) => child.on('exit', resolve));

	await sleep(300); // the writer has judged the old lock stale and is in the gap
	fs.linkSync(lock, `${lock}.keep`); // keep the old file alive: Linux hands a freed inode number straight to the next new file
	fs.rmSync(lock);
	fs.writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' }); // a second writer, alive, now holds it
	const held = fs.statSync(lock).ino;

	await sleep(1200); // the gap is over
	assert.equal(fs.existsSync(file), false, 'the writer got in while another holder had the lock (double hold)');
	assert.equal(fs.statSync(lock).ino, held, "the holder's lock was destroyed");
	fs.rmSync(lock);
	assert.equal(await exited, 0);
	assert.match(fs.readFileSync(file, 'utf8'), /SUMMARY_IDLE=101/);
});

test('release leaves a lock that is not ours (our own was broken as stale)', () => {
	const dir = tmpDir();
	const file = path.join(dir, 'server.env');
	const lock = `${file}.lock`;
	let theirs;

	withEnvLock(file, () => {
		fs.linkSync(lock, `${lock}.keep`); // keep our file alive so the next one cannot get its inode number back (Linux reuses freed ones)
		fs.rmSync(lock); // broken by someone else while we were slow
		fs.writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' }); // the next writer holds it now
		theirs = fs.statSync(lock).ino;
	});
	assert.equal(fs.existsSync(lock) && fs.statSync(lock).ino, theirs);
});

test('taking the lock removes old temp files of dead writers only', () => {
	const dir = tmpDir();
	const file = path.join(dir, 'server.env');
	const dead = require('node:child_process').spawnSync(process.execPath, ['-e', '0']).pid; // a process id that is gone
	const oldTime = new Date(Date.now() - 100_000);
	const goneOld = path.join(dir, `server.env.${dead}.1700000000000.tmp`);
	const freshDead = path.join(dir, `server.env.${dead}.1800000000000.tmp`);
	const liveOld = path.join(dir, `server.env.${process.pid}.1700000000000.tmp`);
	const other = path.join(dir, 'server.env.keep');

	for (const f of [goneOld, freshDead, liveOld, other]) fs.writeFileSync(f, 'x');
	for (const f of [goneOld, liveOld]) fs.utimesSync(f, oldTime, oldTime);
	withEnvLock(file, () => {});
	assert.equal(fs.existsSync(goneOld), false);
	assert.deepEqual([freshDead, liveOld, other].map((f) => fs.existsSync(f)), [true, true, true]);
});

const HUGE_PID = 2 ** 32 + 1; // no process can have this id

test('a temp file with an impossible process id is swept only when old, and never breaks saving', () => {
	const dir = tmpDir();
	const file = path.join(dir, 'server.env');
	const oldTime = new Date(Date.now() - 100_000);
	const odd = path.join(dir, `server.env.${HUGE_PID}.1.tmp`);
	const oddFresh = path.join(dir, `server.env.${HUGE_PID + 1}.1.tmp`);

	for (const f of [odd, oddFresh]) fs.writeFileSync(f, 'x');
	fs.utimesSync(odd, oldTime, oldTime);
	assert.equal(withEnvLock(file, () => 'done'), 'done');
	assert.equal(fs.existsSync(odd), false);
	assert.equal(fs.existsSync(oddFresh), true);
});

for (const content of [`${HUGE_PID}\n`, '99999999999999999999999\n']) {
	test(`a fresh lock holding the impossible process id ${content.trim()} is broken, not waited on`, () => {
		const dir = tmpDir();
		const file = path.join(dir, 'server.env');

		fs.writeFileSync(`${file}.lock`, content);
		const start = Date.now();

		assert.equal(withEnvLock(file, () => 'done'), 'done');
		assert.ok(Date.now() - start < 5000);
	});
}
