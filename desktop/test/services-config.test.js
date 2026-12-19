const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServicesController, readConfig, valid } = require('../services/controller');

test('only listed settings with listed values are accepted (run.sh reads them as data)', () => {
	assert.equal(valid('CONTEXT', '131072'), true);
	assert.equal(valid('CACHE_TYPE', 'f16'), true);
	for (const [k, v] of [['CONTEXT', '12345'], ['CACHE_TYPE', '$(rm -rf ~)'], ['GPU_LAYERS', '9;9'], ['PARALLEL', '9'], ['FLASH_ATTN', 'maybe'], ['PATH', '/tmp']]) assert.equal(valid(k, v), false, `${k}=${v}`);
});

test('config-set writes the file (0600), keeps the rest, refuses a bad value without writing', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const configFile = path.join(dir, 'server.env');
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile });
	assert.equal((await c.run('config-get')).config.CONTEXT, '65536'); // defaults with no file
	assert.equal((await c.run('config-set', { config: { CONTEXT: '32768', CACHE_TYPE: 'q4_0' } })).ok, true);
	assert.equal((fs.statSync(configFile).mode & 0o777).toString(8), '600');
	assert.deepEqual([readConfig(configFile).CONTEXT, readConfig(configFile).CACHE_TYPE, readConfig(configFile).DRAFTER], ['32768', 'q4_0', 'on']);
	const before = fs.readFileSync(configFile, 'utf8');
	const refused = await c.run('config-set', { config: { CONTEXT: '65536', CACHE_TYPE: 'evil' } });
	assert.equal(refused.ok, false);
	assert.equal(fs.readFileSync(configFile, 'utf8'), before);
});

test('Phoenix runs from the one image, published on 127.0.0.1:6026 only, with its data mounted', () => {
	const { phoenixRunArgs, PHOENIX } = require('../services/controller');
	const args = phoenixRunArgs('/data/phoenix');
	assert.equal(args[0], 'run');
	assert.equal(args[args.indexOf('-p') + 1], '127.0.0.1:6026:6006'); // never 0.0.0.0, never 6006 / 6016
	assert.equal(args[args.indexOf('-v') + 1], '/data/phoenix:/phoenix-data');
	assert.ok(args.includes('PHOENIX_WORKING_DIR=/phoenix-data'));
	assert.ok(args.includes('PHOENIX_ENABLE_AUTH=false'));
	assert.equal(args[args.indexOf('--name') + 1], 'llama-phoenix');
	assert.equal(args.at(-1), 'arizephoenix/phoenix:latest');
	assert.equal(args.filter((a) => a === '-p').length, 1);
	assert.equal(PHOENIX.url, 'http://127.0.0.1:6026');
});

test('Phoenix "open" hands its address to the app, and other actions are refused', async () => {
	const opened = [];
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const c = createServicesController({ runSh: '/x', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile: path.join(dir, 'e'), docker: '/nonexistent-docker', openUrl: (u) => opened.push(u) });
	assert.equal((await c.run('open', { name: 'traces' })).ok, true);
	assert.deepEqual(opened, ['http://127.0.0.1:6026']);
	assert.equal((await c.run('reset', { name: 'traces' })).ok, false);
	const status = await c.run('status');
	assert.equal(status.traces.running, false); // no docker: reported as not running, not a crash
});

test('SearXNG runs from the one image, published on 127.0.0.1:8888 only, with its settings mounted', () => {
	const { searxngRunArgs, SEARXNG } = require('../services/controller');
	const args = searxngRunArgs('/data/searxng');
	assert.equal(args[0], 'run');
	assert.equal(args[args.indexOf('-p') + 1], '127.0.0.1:8888:8080'); // never 0.0.0.0
	assert.equal(args[args.indexOf('-v') + 1], '/data/searxng:/etc/searxng');
	assert.equal(args[args.indexOf('--name') + 1], 'llama-searxng');
	assert.equal(args.at(-1), 'searxng/searxng:latest');
	assert.equal(args.filter((a) => a === '-p').length, 1);
	assert.equal(SEARXNG.url, 'http://127.0.0.1:8888');
});

test('the SearXNG settings.yml enables JSON, gets a random key once, never overwrites, and never logs the key', () => {
	const { writeSearxngSettings } = require('../services/controller');
	const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'svc-')), 'searxng');
	const logged = [];
	const realLog = console.log;
	console.log = (...a) => logged.push(a.join(' '));
	try {
		assert.equal(writeSearxngSettings(dir, () => 'a'.repeat(64)), true);
		const file = path.join(dir, 'settings.yml');
		const text = fs.readFileSync(file, 'utf8');
		assert.match(text, /use_default_settings: true/);
		assert.match(text, /secret_key: "a{64}"/);
		assert.match(text, /limiter: false/);
		assert.match(text, /image_proxy: false/);
		assert.match(text, /formats:\n    - html\n    - json/);
		assert.match(text, /instance_name: "Margin search"/);
		assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
		assert.equal(writeSearxngSettings(dir, () => 'b'.repeat(64)), false); // already there: left alone
		assert.equal(fs.readFileSync(file, 'utf8'), text);
	} finally {
		console.log = realLog;
	}
	assert.equal(logged.join('').includes('a'.repeat(64)), false);
	// the default generator is 32 random bytes as hex, different each time
	const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'svc-')), 's');
	const third = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'svc-')), 's');
	writeSearxngSettings(other);
	writeSearxngSettings(third);
	const key = (d) => /secret_key: "([0-9a-f]{64})"/.exec(fs.readFileSync(path.join(d, 'settings.yml'), 'utf8'))?.[1];
	assert.ok(key(other) && key(third) && key(other) !== key(third));
});

test('the search part refuses unknown actions and reports no Docker as not running', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const c = createServicesController({ runSh: '/x', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile: path.join(dir, 'e'), docker: '/nonexistent-docker', searxngDir: path.join(dir, 'sx') });
	assert.equal((await c.run('open', { name: 'search' })).ok, false);
	const status = await c.run('status');
	assert.equal(status.search.running, false);
	assert.deepEqual(status.search.actions, ['open-docker']);
	assert.equal(fs.existsSync(path.join(dir, 'sx')), false); // nothing written by a status check
});

test('the elapsed time of a process (ps etime) is read as seconds', () => {
	const { elapsedSeconds } = require('../services/controller');
	assert.equal(elapsedSeconds('  12:04\n'), 724);
	assert.equal(elapsedSeconds('01:12:04'), 4324);
	assert.equal(elapsedSeconds('3-01:12:04'), 3 * 86400 + 4324);
	assert.equal(elapsedSeconds('00:09'), 9);
});

test('status reports when the store started, from the real process on its port', async () => {
	const http = require('node:http');
	const server = http.createServer((q, r) => r.end('{}'));
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	const url = `http://127.0.0.1:${server.address().port}`;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: url, storeUrl: url, configFile: path.join(dir, 'server.env'), docker: '/nonexistent' });
	const before = Math.floor(Date.now() / 1000);
	const status = await c.run('status');
	server.close();
	assert.ok(status.model.running);
	assert.ok(status.model.since >= before - 5 && status.model.since <= before + 1, `since ${status.model.since}`);
});

test('server tuning keys have defaults, reject bad values, and run.sh uses every one (they cannot drift)', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const file = path.join(dir, 'server.env');
	const none = readConfig(file);
	assert.deepEqual([none.UBATCH, none.DRAFT_N, none.CACHE_RAM, none.CHECKPOINT_STEP], ['2048', '2', '8192', '2048']);
	fs.writeFileSync(file, 'UBATCH=1024\nDRAFT_N=3\nCACHE_RAM=0\nCHECKPOINT_STEP=4096\n');
	const set = readConfig(file);
	assert.deepEqual([set.UBATCH, set.DRAFT_N, set.CACHE_RAM, set.CHECKPOINT_STEP], ['1024', '3', '0', '4096']);
	fs.writeFileSync(file, 'UBATCH=99\nDRAFT_N=$(x)\nCACHE_RAM=-1\nCHECKPOINT_STEP=7\n');
	const bad = readConfig(file);
	assert.deepEqual([bad.UBATCH, bad.DRAFT_N, bad.CACHE_RAM, bad.CHECKPOINT_STEP], ['2048', '2', '8192', '2048']);
	const run = fs.readFileSync(path.join(__dirname, '..', '..', 'run.sh'), 'utf8');
	const allow = run.match(/^\s*(CONTEXT\|[A-Z_|]+\))/m)[1];
	for (const k of ['UBATCH', 'DRAFT_N', 'CACHE_RAM', 'CHECKPOINT_STEP']) assert.ok(allow.split('|').includes(k) || allow.includes(`|${k}|`) || allow.includes(`|${k})`), `${k} in the server.env allowlist`);
	for (const flag of ['-b "$UBATCH"', '-ub "$UBATCH"', '--cache-ram "$CACHE_RAM"', '-cms "$CHECKPOINT_STEP"', '--spec-draft-n-max "$DRAFT_N"']) assert.ok(run.includes(flag), `run.sh passes ${flag}`);
});

test('config-set keeps the two model file names the chat store wrote (MODEL_FILE, SUMMARY_FILE) and never writes an unsafe one', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const configFile = path.join(dir, 'server.env');
	fs.writeFileSync(configFile, 'CONTEXT=8192\nMODEL_FILE=gemma-4-12B-it-Q4_0.gguf\nSUMMARY_FILE=helper.gguf\nEMBEDDING_FILE=bge-small.gguf\nMODEL_FILE=older.gguf\n');
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile });
	assert.equal((await c.run('config-set', { config: { CONTEXT: '32768' } })).ok, true);
	const text = fs.readFileSync(configFile, 'utf8');
	assert.match(text, /^MODEL_FILE=gemma-4-12B-it-Q4_0\.gguf$/m); // the first line of a key is the one run.sh reads
	assert.match(text, /^SUMMARY_FILE=helper\.gguf$/m);
	assert.match(text, /^EMBEDDING_FILE=bge-small\.gguf$/m); // the meaning-search model's name survives a save of the dialog
	assert.equal((text.match(/^MODEL_FILE=/gm) || []).length, 1);
	assert.match(text, /^CONTEXT=32768$/m);
	// the dialog cannot set them, and a hand-edited unsafe name is dropped on the next save
	assert.equal((await c.run('config-set', { config: { MODEL_FILE: 'x.gguf' } })).ok, false);
	fs.writeFileSync(configFile, 'MODEL_FILE=../evil.gguf\nSUMMARY_FILE=a/b.gguf\n');
	assert.equal((await c.run('config-set', { config: { CONTEXT: '8192' } })).ok, true);
	assert.doesNotMatch(fs.readFileSync(configFile, 'utf8'), /FILE=/);
});

test('config-set keeps the drafter and vision names bound to the model (MTP_FILE, MMPROJ_FILE), and run.sh reads the same five file keys', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const configFile = path.join(dir, 'server.env');
	fs.writeFileSync(configFile, 'MODEL_FILE=m.gguf\nMTP_FILE=mtp-m.gguf\nMMPROJ_FILE=mmproj-m.gguf\nCONTEXT=8192\nMTP_FILE=mtp-older.gguf\n');
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile });
	assert.equal((await c.run('config-set', { config: { DRAFTER: 'off' } })).ok, true);
	const text = fs.readFileSync(configFile, 'utf8');
	assert.match(text, /^MTP_FILE=mtp-m\.gguf$/m); // saving Configure must not turn the drafter off by losing its file name
	assert.match(text, /^MMPROJ_FILE=mmproj-m\.gguf$/m);
	assert.equal((text.match(/^MTP_FILE=/gm) || []).length, 1);
	assert.equal((await c.run('config-set', { config: { MTP_FILE: 'x.gguf' } })).ok, false); // the dialog still cannot set them
	fs.writeFileSync(configFile, 'MTP_FILE=../evil.gguf\nMMPROJ_FILE=a/b.gguf\n');
	assert.equal((await c.run('config-set', { config: { CONTEXT: '8192' } })).ok, true);
	assert.doesNotMatch(fs.readFileSync(configFile, 'utf8'), /FILE=/);
	const run = fs.readFileSync(path.join(__dirname, '..', '..', 'run.sh'), 'utf8');
	assert.ok(run.includes('MODEL_FILE|SUMMARY_FILE|EMBEDDING_FILE|MTP_FILE|MMPROJ_FILE)'), 'run.sh allows the same five names');
});

test('config-set keeps a file name that ends in .GGUF in capitals, as run.sh and the store accept it', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const configFile = path.join(dir, 'server.env');
	fs.writeFileSync(configFile, 'MODEL_FILE=Big.GGUF\nMTP_FILE=mtp-Big.GGUF\n');
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile });
	assert.equal((await c.run('config-set', { config: { CONTEXT: '8192' } })).ok, true);
	const text = fs.readFileSync(configFile, 'utf8');
	assert.match(text, /^MODEL_FILE=Big\.GGUF$/m);
	assert.match(text, /^MTP_FILE=mtp-Big\.GGUF$/m);
});

test('config-set merges what the chat store wrote while the dialog was open, and replaces the file whole (temp file, then rename)', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const configFile = path.join(dir, 'server.env');
	fs.writeFileSync(configFile, 'CONTEXT=8192\n');
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile });
	// the store saves its two names after the dialog was opened and before the person pressed Save: the getter runs while the new values are read
	const config = { CACHE_TYPE: 'q4_0', get CONTEXT() { fs.appendFileSync(configFile, 'MODEL_FILE=fresh.gguf\nSUMMARY_FILE=helper.gguf\n'); return '16384'; } };
	assert.equal((await c.run('config-set', { config })).ok, true);
	const text = fs.readFileSync(configFile, 'utf8');
	assert.match(text, /^MODEL_FILE=fresh\.gguf$/m);
	assert.match(text, /^SUMMARY_FILE=helper\.gguf$/m);
	assert.match(text, /^CONTEXT=16384$/m);
	assert.equal(fs.readdirSync(dir).filter((n) => n.startsWith('server.env.')).length, 0, 'no temp file is left behind');
	assert.equal((fs.statSync(configFile).mode & 0o777).toString(8), '600');
});

test('config-set takes the shared server.env.lock, breaks a stale one (dead owner, old file) and lets it go', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
	const configFile = path.join(dir, 'server.env');
	const c = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile });
	fs.writeFileSync(`${configFile}.lock`, '999999\n');
	fs.utimesSync(`${configFile}.lock`, 1, 1);
	assert.equal((await c.run('config-set', { config: { CONTEXT: '16384' } })).ok, true);
	assert.equal(fs.existsSync(`${configFile}.lock`), false);
	assert.match(fs.readFileSync(configFile, 'utf8'), /^CONTEXT=16384$/m);
});
