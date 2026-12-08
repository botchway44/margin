const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dataDir, NAME, LEGACY_NAME } = require('../datadir');

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'margin-home-'));

test('the names', () => {
	assert.equal(NAME, '.margin');
	assert.equal(LEGACY_NAME, '.llama-ui-lab');
});

test('a fresh home uses ~/.margin', () => {
	const h = home();

	assert.equal(dataDir(h), path.join(h, '.margin'));
});

test('only the old folder: it stays in use until the store moves it', () => {
	const h = home();

	fs.mkdirSync(path.join(h, '.llama-ui-lab'));
	assert.equal(dataDir(h), path.join(h, '.llama-ui-lab'));
});

test('the new folder wins, also when the old one is still there or is a link to it', () => {
	const h = home();

	fs.mkdirSync(path.join(h, '.margin'));
	fs.mkdirSync(path.join(h, '.llama-ui-lab'));
	assert.equal(dataDir(h), path.join(h, '.margin'));
	fs.rmdirSync(path.join(h, '.llama-ui-lab'));
	fs.symlinkSync('.margin', path.join(h, '.llama-ui-lab'));
	assert.equal(dataDir(h), path.join(h, '.margin'));
});

test('a home taken from the environment is honoured', () => {
	const h = home();

	assert.equal(dataDir(undefined, { HOME: h }), path.join(h, '.margin'));
});

test('MARGIN_DATA_DIR overrides everything', () => {
	assert.equal(dataDir(undefined, { MARGIN_DATA_DIR: '/tmp/scratch-margin', HOME: '/nope' }), '/tmp/scratch-margin');
});
