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
