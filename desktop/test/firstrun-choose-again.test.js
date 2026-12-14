'use strict';
// C-333 S1, B6: a model that was downloaded, then its file deleted by hand. Against a REAL chat store process (temp data folder, fake Hugging Face, fake llama-server).
// Without "choose again" the store says "The model file is gone" (a failure with a way forward); with it, the chooser starts from the choice.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rigFor = async (opts) => {
	const { makeRig } = await import('./support/firstrun-rig.mjs');
	const rig = await makeRig(opts);

	await rig.startStore();

	return rig;
};

/** Download the suggested chat model to the end, then stop the model and the store (the app was closed) and delete the model file by hand. */
async function downloadedThenDeleted(rig) {
	const d = rig.driver();

	await d.run('start');
	await rig.until(d, (s) => s.screen === 'starting' || s.screen === 'ready');
	const file = path.join(rig.data, 'models', 'chat.gguf');

	assert.ok(fs.existsSync(file));
	await rig.stopLlama();
	await rig.killStore();
	fs.rmSync(file);
	await rig.startStore();
}

test('B6: the file is gone: the machine shows "The model file is gone" and its two actions; the file is never "starting"', async () => {
	const rig = await rigFor({ chatMiB: 3, summaryMiB: 1, pace: 0 });

	try {
		await downloadedThenDeleted(rig);
		const d = rig.driver();
		const s = await d.state();

		assert.equal(s.screen, 'failed');
		assert.equal(s.data.kind, 'gone');
		assert.deepEqual(s.actions, ['start', 'chooseAnother']);
		assert.equal(rig.modelStarts, 1, 'the model was not started again for a file that is not there');
	} finally { await rig.stop(); }
});

test('"Set up a model" / "Choose another model" (chooseAgain): the chooser starts from the suggestion, and what was downloaded stays on disk', async () => {
	const rig = await rigFor({ chatMiB: 3, summaryMiB: 1, pace: 0 });

	try {
		await downloadedThenDeleted(rig);
		const keptSummary = path.join(rig.data, 'models-summary', 'helper.gguf');
		const d = rig.driver({ chooseAgain: true });
		const s = await d.state();

		assert.equal(s.screen, 'suggest');
		assert.deepEqual(s.actions, ['start', 'chooseAnother']);
		assert.equal(JSON.parse(fs.readFileSync(path.join(rig.data, 'firstrun.json'), 'utf8')).state, 'choosing');
		assert.equal(fs.existsSync(keptSummary), true, 'files already downloaded are kept');
		// and the person can go on: download again, and the model starts
		await d.run('start');
		const ready = await rig.until(d, (x) => x.screen === 'ready', 30);

		assert.equal(ready.screen, 'ready');
		assert.match(fs.readFileSync(path.join(rig.data, 'server.env'), 'utf8'), /MODEL_FILE=chat\.gguf/);
	} finally { await rig.stop(); }
});

test('chooseAgain is asked once, the first time the store answers; a later look does not forget a new choice', async () => {
	const rig = await rigFor({ chatMiB: 3, summaryMiB: 1, pace: 0 });

	try {
		const d = rig.driver({ chooseAgain: true });

		await d.state();
		await d.run('chooseAnother');
		const list = await d.state();

		assert.equal(list.screen, 'choose');
		await d.tick();
		assert.equal((await d.state()).screen, 'choose');
	} finally { await rig.stop(); }
});
