'use strict';
// C-333 S4 (docs/plans/change-model.md 3.6): the desktop half of changing the chat model, against a REAL chat store process and a FAKE llama-server (a node script named
// llama-server, so the app's own "is this llama-server" check accepts it). The model it runs is chosen by the NAME of the model file (support/fake-llama/llama-server).
// The old model is running, a switch is asked for, and each test looks at STATE: server.env, which model the fake server was started with, switch.json, the watchdog.
// Nothing of the owner's is touched: temp folders, spare ports, fake files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const OLD = { id: 'old', label: 'Old model', file: 'old.gguf', source: 'found', verified: false, drafter: 'mtp-old.gguf' };
const NEW = { id: 'new', label: 'New model', file: 'new.gguf', drafter: 'mtp-new.gguf' };
const rigWith = async (models, options) => {
	const { makeSwitchRig } = await import('./support/switch-rig.mjs');
	const rig = await makeSwitchRig({ models: [OLD, ...models], ...options });

	await rig.startFirst();

	return rig;
};
const last = (list) => list[list.length - 1];

test('a switch that works: server.env points at the new model and its drafter, the fake server was started with them, and the switch is committed', async () => {
	const rig = await rigWith([NEW]);

	try {
		assert.deepEqual([last(rig.starts()).model, last(rig.starts()).drafter], ['old.gguf', 'mtp-old.gguf']);
		const answer = await rig.controller.run('switch-model', { id: 'new' });

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(answer.label, 'New model');
		assert.deepEqual([last(rig.starts()).model, last(rig.starts()).drafter], ['new.gguf', 'mtp-new.gguf'], 'the server was restarted on the new files');
		assert.equal(rig.starts().length, 2);
		assert.match(rig.env(), /MODEL_FILE=new\.gguf\n/);
		assert.match(rig.env(), /MTP_FILE=mtp-new\.gguf\n/);
		assert.ok(rig.env().startsWith('CONTEXT=65536\r\nSOMETHING_ELSE=kept\n'), 'every other line is kept, the CRLF too');
		assert.equal(rig.record().state, 'done');
		assert.equal(rig.active(), 'new.gguf');
		assert.equal(await rig.health(), 200);
		assert.deepEqual(rig.screen.filter((s) => s[0] !== 'progress').map((s) => s[0]), ['begin', 'done']);
		assert.equal(rig.controller.partWanted('model'), true, 'the watchdog is released');
		assert.equal(rig.controller.partWanted('store'), true, 'nothing was marked as stopped by the person');
		assert.ok(fs.existsSync(path.join(rig.data, 'models', 'old.gguf')), 'the old model file is still there');
	} finally { await rig.stop(); }
});

test('a model the new llama.cpp cannot load: it exits at once, Margin goes back to the old one and says why in one sentence', async () => {
	const rig = await rigWith([{ id: 'bad', label: 'Bad model', file: 'bad-exit-arch.gguf' }]);
	const before = rig.envBytes();

	try {
		const answer = await rig.controller.run('switch-model', { id: 'bad' });

		assert.equal(answer.ok, false);
		assert.equal(answer.rolledBack, true);
		assert.equal(answer.error, 'Bad model did not start, so Margin went back to Old model. It needs a newer llama.cpp than the one Margin has.');
		assert.equal(rig.envBytes().toString(), before.toString(), 'server.env is back as it was');
		assert.deepEqual(rig.starts().map((s) => s.model), ['old.gguf', 'bad-exit-arch.gguf', 'old.gguf'], 'the old model was started again, with its drafter');
		assert.equal(last(rig.starts()).drafter, 'mtp-old.gguf');
		assert.equal(rig.record().state, 'rolled-back');
		assert.equal(rig.record().reason, 'too-new');
		assert.equal(await rig.health(), 200);
		assert.equal(rig.controller.partWanted('model'), true);
		assert.deepEqual(rig.screen.filter((s) => s[0] !== 'progress').map((s) => s[0]), ['begin', 'done']);
	} finally { await rig.stop(); }
});

test('the reason follows what llama-server said: out of memory points at the context setting', async () => {
	const rig = await rigWith([{ id: 'mem', label: 'Mem model', file: 'mem-exit-mem.gguf' }]);

	try {
		const answer = await rig.controller.run('switch-model', { id: 'mem' });

		assert.equal(answer.rolledBack, true);
		assert.match(answer.error, /It needed more memory than was free\. A smaller context \(Systems > Chat model > Configure\) may help\.$/);
	} finally { await rig.stop(); }
});

test('a model that never becomes healthy: the wait ends at the time limit and Margin goes back', async () => {
	const rig = await rigWith([{ id: 'stuck', label: 'Stuck model', file: 'stuck-never.gguf' }], { controllerOptions: { modelSwitchTimes: { readyTimeoutMs: 2500, downGraceMs: 6000, pollMs: 100 } } });

	try {
		const answer = await rig.controller.run('switch-model', { id: 'stuck' });

		assert.equal(answer.rolledBack, true, JSON.stringify(answer));
		assert.equal(rig.record().reason, 'never-answered');
		assert.deepEqual(rig.starts().map((s) => s.model), ['old.gguf', 'stuck-never.gguf', 'old.gguf']);
		assert.match(rig.env(), /MODEL_FILE=old\.gguf\n/);
		assert.equal(await rig.health(), 200);
	} finally { await rig.stop(); }
});

test('a model that takes a long time but is healthy is NOT a failure (loading is not down)', async () => {
	// it answers 503 for 2.5 s: longer than the 1 s "down" grace, shorter than the time limit
	const rig = await rigWith([{ id: 'slow', label: 'Slow model', file: 'big-slow.gguf' }], { controllerOptions: { modelSwitchTimes: { readyTimeoutMs: 20000, downGraceMs: 1000, pollMs: 100 } } });

	try {
		const answer = await rig.controller.run('switch-model', { id: 'slow' });

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'done');
		assert.equal(rig.starts().length, 2, 'started once, never restarted');
		assert.ok(rig.screen.some((s) => s[0] === 'progress' && /Switching to Slow model/.test(s[1])), 'the loading screen said what is happening');
	} finally { await rig.stop(); }
});

test('a model that is alive but fails every request is rolled back (the C-119 rule: an open port is not a working model)', async () => {
	const rig = await rigWith([{ id: 'sick', label: 'Sick model', file: 'sick-fail.gguf' }]);

	try {
		const answer = await rig.controller.run('switch-model', { id: 'sick' });

		assert.equal(answer.rolledBack, true, JSON.stringify(answer));
		assert.equal(rig.record().reason, 'failing');
		assert.equal(last(rig.starts()).model, 'old.gguf');
		assert.equal(await rig.health(), 200);
	} finally { await rig.stop(); }
});

test('the new server is killed in the middle of loading: Margin goes back to the old model', async () => {
	const rig = await rigWith([{ id: 'kill', label: 'Kill model', file: 'kill-slow.gguf' }]);

	try {
		const pending = rig.controller.run('switch-model', { id: 'kill' });

		for (let i = 0; i < 100 && !rig.starts().some((s) => s.model === 'kill-slow.gguf'); i++) await new Promise((r) => setTimeout(r, 50));
		process.kill(rig.starts().find((s) => s.model === 'kill-slow.gguf').pid, 'SIGKILL');
		const answer = await pending;

		assert.equal(answer.rolledBack, true, JSON.stringify(answer));
		assert.equal(rig.record().reason, 'exited');
		assert.equal(last(rig.starts()).model, 'old.gguf');
		assert.equal(await rig.health(), 200);
	} finally { await rig.stop(); }
});

test('the old model will not come back either: server.env is still restored, nothing is deleted, and the person is told to choose another model', async () => {
	// "flaky" starts once and refuses to start again
	const rig = await makeFlaky();

	try {
		const answer = await rig.controller.run('switch-model', { id: 'bad' });

		assert.equal(answer.rolledBack, true);
		assert.equal(answer.oldFailed, true);
		assert.match(answer.error, /^Bad model did not start, so Margin went back to Old flaky model\..* Old flaky model did not start either\. Choose another model\.$/);
		assert.match(rig.env(), /MODEL_FILE=old-flaky\.gguf\n/);
		assert.ok(fs.existsSync(path.join(rig.data, 'models', 'old-flaky.gguf')) && fs.existsSync(path.join(rig.data, 'models', 'bad-exit-arch.gguf')), 'no model file was deleted');
		assert.ok(rig.screen.some((s) => s[0] === 'failed'), 'the failure screen is shown');
		assert.deepEqual(rig.screen.find((s) => s[0] === 'failed')[3], { chooser: true }, 'the record is closed (rolled back): choosing another model is safe');
		assert.equal(rig.controller.partWanted('model'), true, 'even then the watchdog is released');
	} finally { await rig.stop(); }

	async function makeFlaky() {
		const { makeSwitchRig } = await import('./support/switch-rig.mjs');
		const r = await makeSwitchRig({ models: [{ id: 'old', label: 'Old flaky model', file: 'old-flaky.gguf', source: 'found', verified: false }, { id: 'bad', label: 'Bad model', file: 'bad-exit-arch.gguf' }] });

		await r.startFirst();

		return r;
	}
});

test('the watchdog is held for the whole switch (the waiting included) and released after every kind of ending', async () => {
	const cases = [['ok', { id: 'g', label: 'G', file: 'good.gguf' }], ['fails', { id: 'b', label: 'B', file: 'b-exit-arch.gguf' }], ['refused', null]];

	for (const [name, model] of cases) {
		const rig = await rigWith(model ? [model] : []);
		const seen = [];

		try {
			const seenStore = [];
			const watch = setInterval(() => { seen.push(rig.controller.partWanted('model')); seenStore.push(rig.controller.partWanted('store')); }, 25);
			const answer = await rig.controller.run('switch-model', { id: model ? model.id : 'nothing-like-this' });

			clearInterval(watch);
			assert.equal(answer.ok, name === 'ok', `${name}: ${JSON.stringify(answer)}`);
			if (model) assert.ok(seen.length >= 4 && seen.every((w) => w === false), `${name}: the watchdog was held at every look (${seen.length} looks)`);
			if (model) assert.ok(seenStore.length >= 4 && seenStore.every((w) => w === true), `${name}: the STORE's watchdog keeps working during the switch (the switch cannot finish or go back without the store)`);
			assert.equal(rig.controller.partWanted('model'), true, `${name}: released`);
			assert.equal(rig.controller.partWanted('store'), true, `${name}: the store keeper is not affected`);
		} finally { await rig.stop(); }
	}
});

/** The store answers 503 to the POSTs whose route contains `part`, `count` times (Infinity: always). Restores global fetch in restore(). */
function storeRefuses(part, count) {
	const real = globalThis.fetch;
	const seen = { calls: 0 };

	globalThis.fetch = async (url, options) => {
		if (String(url).includes(part) && options?.method === 'POST' && seen.calls < count) {
			seen.calls++;

			return new Response(JSON.stringify({ error: 'The chat store did not answer.' }), { status: 503, headers: { 'content-type': 'application/json' } });
		}

		return real(url, options);
	};

	return { seen, restore: () => { globalThis.fetch = real; } };
}
const fast = { readyTimeoutMs: 20000, downGraceMs: 6000, pollMs: 60 };

test('the store refuses the rollback several times and then recovers: Margin keeps asking and the old model comes back', async () => {
	const rig = await rigWith([{ id: 'bad', label: 'Bad model', file: 'bad-exit-arch.gguf' }], { controllerOptions: { modelSwitchTimes: fast } });
	const refusing = storeRefuses('/api/models/switch/rollback', 5);

	try {
		const answer = await rig.controller.run('switch-model', { id: 'bad' });

		assert.equal(refusing.seen.calls, 5, 'it was refused five times, more than the old three tries');
		assert.equal(answer.rolledBack, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'rolled-back');
		assert.match(rig.env(), /MODEL_FILE=old\.gguf\n/);
		assert.equal(last(rig.starts()).model, 'old.gguf');
		assert.equal(await rig.health(), 200);
		assert.deepEqual(rig.screen.filter((s) => s[0] !== 'progress').map((s) => s[0]), ['begin', 'done']);
	} finally { refusing.restore(); await rig.stop(); }
});

test('the store never takes the rollback: the person sees a failure with what to do (never the chat), the record stays pending, and the next start finishes going back', async () => {
	const rig = await rigWith([{ id: 'bad', label: 'Bad model', file: 'bad-exit-arch.gguf' }], { controllerOptions: { modelSwitchTimes: { ...fast, rollbackWindowMs: 1200 } } });
	const refusing = storeRefuses('/api/models/switch/rollback', Infinity);

	try {
		const answer = await rig.controller.run('switch-model', { id: 'bad' });

		assert.equal(answer.ok, false);
		assert.equal(answer.rolledBack, false);
		assert.match(answer.error, /^Margin could not put Old model back\. Close Margin and open it again: it finishes going back to Old model when it starts\./);
		const failed = rig.screen.filter((s) => s[0] === 'failed');

		assert.equal(failed.length, 1, 'the failed view is shown');
		assert.equal(failed[0][2], answer.error);
		assert.deepEqual(failed[0][3], { chooser: false }, 'no "Choose another model": the record is still pending, a model chosen there would be undone by the next recovery');
		assert.equal(rig.screen.some((s) => s[0] === 'done'), false, 'the chat is NOT opened as if nothing happened');
		assert.ok(refusing.seen.calls >= 3, `it asked more than three times (${refusing.seen.calls})`);
		assert.equal(rig.record().state, 'pending');
		assert.match(rig.env(), /MODEL_FILE=bad-exit-arch\.gguf\n/, 'nothing was invented: the store never wrote the old setting back');
		assert.equal(rig.controller.partWanted('model'), true, 'the hold is released even then');
		refusing.restore();
		// the next start (recover-switch) finishes the job
		const again = await rig.makeController().run('recover-switch');

		assert.equal(again.ok, true, JSON.stringify(again));
		assert.equal(rig.record().state, 'rolled-back');
		assert.match(rig.env(), /MODEL_FILE=old\.gguf\n/);
		assert.equal(await rig.health(), 200);
	} finally { refusing.restore(); await rig.stop(); }
});

test('the store hiccups when the new model has answered: the commit is asked again and a working model is NOT rolled back', async () => {
	const rig = await rigWith([NEW], { controllerOptions: { modelSwitchTimes: fast } });
	const refusing = storeRefuses('/api/models/switch/commit', 3);

	try {
		const answer = await rig.controller.run('switch-model', { id: 'new' });

		assert.equal(refusing.seen.calls, 3);
		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'done');
		assert.equal(rig.starts().length, 2, 'the new model was never restarted or replaced');
	} finally { refusing.restore(); await rig.stop(); }
});

/** Runs `before(url, options)` ahead of the real fetch for the store's POSTs whose path is exactly `route`; it may answer instead (return a Response). */
function storeIntercept(route, before) {
	const real = globalThis.fetch;
	let calls = 0;

	globalThis.fetch = async (url, options) => {
		if (options?.method === 'POST' && new URL(String(url)).pathname === route) {
			calls++;
			const instead = await before(calls, () => real(url, options));

			if (instead) return instead;
		}

		return real(url, options);
	};

	return { calls: () => calls, restore: () => { globalThis.fetch = real; } };
}
const refusal503 = () => new Response(JSON.stringify({ error: 'The chat store did not answer.' }), { status: 503, headers: { 'content-type': 'application/json' } });

test('the reply to the prepare is lost but the store did prepare: Margin carries on with the recorded switch (never leaves the new settings behind)', async () => {
	const rig = await rigWith([NEW], { controllerOptions: { modelSwitchTimes: fast } });
	const lost = storeIntercept('/api/models/switch', async (n, real) => { if (n === 1) { await real(); return refusal503(); } return null; });

	try {
		const answer = await rig.controller.run('switch-model', { id: 'new' });

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'done');
		assert.equal(rig.active(), 'new.gguf');
	} finally { lost.restore(); await rig.stop(); }
});

test('the reply to the commit is lost but the store committed: the switch counts as done, never a rollback of a finished switch', async () => {
	const rig = await rigWith([NEW], { controllerOptions: { modelSwitchTimes: fast } });
	const lost = storeIntercept('/api/models/switch/commit', async (n, real) => { await real(); return refusal503(); });

	try {
		const answer = await rig.controller.run('switch-model', { id: 'new' });

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'done');
		assert.match(rig.env(), /MODEL_FILE=new\.gguf\n/);
	} finally { lost.restore(); await rig.stop(); }
});

test('the new model dies while the store is away for the commit: it is checked again before the late commit, and Margin goes back instead of committing a dead model', async () => {
	const rig = await rigWith([NEW], { controllerOptions: { modelSwitchTimes: fast } });
	const hiccup = storeIntercept('/api/models/switch/commit', async (n) => {
		if (n !== 1) return null;
		process.kill(last(rig.starts()).pid, 'SIGKILL'); // the new server dies while the first commit is refused
		await new Promise((r) => setTimeout(r, 300));

		return refusal503();
	});

	try {
		const answer = await rig.controller.run('switch-model', { id: 'new' });

		assert.equal(answer.ok, false, JSON.stringify(answer));
		assert.equal(answer.rolledBack, true);
		assert.equal(rig.record().state, 'rolled-back');
		assert.equal(hiccup.calls(), 1, 'the late commit was never sent for a dead model');
		assert.equal(last(rig.starts()).model, 'old.gguf');
		assert.equal(await rig.health(), 200);
	} finally { hiccup.restore(); await rig.stop(); }
});

test('recovery: the new model answers and the store hiccups on the commit: it is asked again (not rolled back)', async () => {
	const rig = await rigWith([NEW], { controllerOptions: { modelSwitchTimes: fast } });

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'new' })).status, 200);
		await rig.controller.run('restart', { name: 'model', quiet: true });
		await rig.waitHealthy();
		const refusing = storeRefuses('/api/models/switch/commit', 3);

		try {
			const answer = await rig.makeController({ modelSwitchTimes: fast }).run('recover-switch');

			assert.equal(refusing.seen.calls, 3);
			assert.equal(answer.committed, true, JSON.stringify(answer));
			assert.equal(rig.record().state, 'done');
		} finally { refusing.restore(); }
	} finally { await rig.stop(); }
});

test('recovery: the commit happened but its reply was lost, and the rollback is then told "already finished": it stops asking and reports the switch as finished (no false "could not go back")', async () => {
	const rig = await rigWith([NEW], { controllerOptions: { modelSwitchTimes: fast } });

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'new' })).status, 200); // nothing answers the new model: recovery will try to go back
		for (const st of rig.starts()) { try { process.kill(st.pid, 'SIGKILL'); } catch { /* gone */ } }
		for (let i = 0; i < 100 && (await rig.health()) !== 0; i++) await new Promise((r) => setTimeout(r, 50));
		const racing = storeIntercept('/api/models/switch/rollback', async (n) => { if (n === 1) assert.equal((await rig.store('POST', '/api/models/switch/commit', {})).status, 200); return null; });

		try {
			const began = Date.now();
			const answer = await rig.makeController({ modelSwitchTimes: { ...fast, rollbackWindowMs: 60000 } }).run('recover-switch');

			assert.equal(answer.ok, true, JSON.stringify(answer));
			assert.equal(answer.committed, true);
			assert.ok(Date.now() - began < 15000, 'it did not keep asking for the whole window');
			assert.equal(racing.calls(), 1);
			assert.equal(rig.record().state, 'done');
		} finally { racing.restore(); }
	} finally { await rig.stop(); }
});

test('recovery that cannot reach the store (not paired): a short window, then a failed answer the app shows instead of the chat', async () => {
	const rig = await rigWith([NEW]);

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'new' })).status, 200);
		const unpaired = rig.makeController({ bridgeToken: () => undefined, modelSwitchTimes: { ...fast, pollMs: 50 } });
		const began = Date.now();
		const answer = await unpaired.run('recover-switch', { rollbackWindowMs: 600 });

		assert.equal(answer.pending, true);
		assert.equal(answer.ok, false);
		assert.ok(Date.now() - began < 8000, `gave up in ${Date.now() - began} ms, not after the 10 minute rollback window`);
		assert.equal(rig.record().state, 'pending');
	} finally { await rig.stop(); }
});

test('the STORE crashes while the new model loads: its watchdog (which a switch must not hold) brings it back, and the switch still finishes', async () => {
	const rig = await rigWith([{ id: 'slow', label: 'Slow model', file: 'big-slow.gguf' }], { controllerOptions: { modelSwitchTimes: { readyTimeoutMs: 9000, downGraceMs: 6000, pollMs: 100, rollbackWindowMs: 1500 } } });
	let keeping = true;
	// what the app's store keeper does: while the store is wanted and not answering, start it
	const keeper = (async () => {
		while (keeping) {
			if (rig.controller.partWanted('store') && !(await fetch(`${rig.storeUrl}/health`).then((r) => r.ok, () => false))) await rig.startStore();
			await new Promise((r) => setTimeout(r, 150));
		}
	})();

	try {
		const pending = rig.controller.run('switch-model', { id: 'slow' });

		for (let i = 0; i < 100 && !rig.starts().some((st) => st.model === 'big-slow.gguf'); i++) await new Promise((r) => setTimeout(r, 30));
		await rig.killStore();
		const answer = await pending;

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'done');
		assert.equal(rig.active(), 'big-slow.gguf');
	} finally { keeping = false; await keeper; await rig.stop(); }
});

test('Restart or Stop of the model or the store is refused while a switch is running', async () => {
	const rig = await rigWith([{ id: 'slow', label: 'Slow model', file: 'big-slow.gguf' }]);

	try {
		const pending = rig.controller.run('switch-model', { id: 'slow' });

		await new Promise((r) => setTimeout(r, 300));
		for (const [name, action] of [['model', 'restart'], ['model', 'stop'], ['store', 'restart'], ['store', 'stop']]) {
			const answer = await rig.controller.run(action, { name });

			assert.equal(answer.ok, false, `${name} ${action}`);
			assert.match(answer.error, /changing the model/);
		}
		assert.equal((await pending).ok, true);
		assert.equal(rig.starts().length, 2, 'the refused clicks restarted nothing');
		assert.equal((await rig.controller.run('status')).ok, true, 'and after the switch the panel works again');
	} finally { await rig.stop(); }
});

test('a refusal happens before anything is touched: nothing restarted, server.env and switch.json unchanged', async () => {
	const rig = await rigWith([NEW, { id: 'raw', label: 'Raw', file: 'raw.gguf', source: 'catalog', verified: false }]);
	const before = rig.envBytes().toString();

	try {
		for (const [id, words] of [['old', /already the model Margin is using/], ['raw', /has not been checked/], ['nothing', /does not have that model/]]) {
			const answer = await rig.controller.run('switch-model', { id });

			assert.equal(answer.ok, false);
			assert.equal(answer.refused, true);
			assert.match(answer.error, words);
		}
		assert.equal((await rig.controller.run('switch-model', {})).ok, false);
		assert.equal(rig.starts().length, 1, 'the model was never restarted');
		assert.equal(rig.envBytes().toString(), before);
		assert.equal(rig.record(), null);
		assert.equal(await rig.health(), 200);
	} finally { await rig.stop(); }
});

test('a second switch while one is running is refused, the first goes on', async () => {
	const rig = await rigWith([{ id: 'slow', label: 'Slow model', file: 'big-slow.gguf' }, NEW]);

	try {
		const first = rig.controller.run('switch-model', { id: 'slow' });

		await new Promise((r) => setTimeout(r, 400));
		const second = await rig.controller.run('switch-model', { id: 'new' });

		assert.equal(second.ok, false);
		assert.equal(second.error, 'Margin is already changing the model.');
		assert.equal((await first).ok, true);
		assert.match(rig.env(), /MODEL_FILE=big-slow\.gguf\n/);
	} finally { await rig.stop(); }
});

test('the app without its pairing token cannot switch: the store refuses and nothing changes', async () => {
	const rig = await rigWith([NEW]);
	const before = rig.envBytes().toString();

	try {
		const unpaired = rig.makeController({ bridgeToken: () => undefined });
		const answer = await unpaired.run('switch-model', { id: 'new' });

		assert.equal(answer.ok, false);
		assert.match(answer.error, /needs the Margin app itself/);
		assert.equal(rig.envBytes().toString(), before);
		assert.equal(rig.starts().length, 1);
		// and a page that has only the page token cannot start one straight against the store either
		const direct = await rig.store('POST', '/api/models/switch', { id: 'new' }, { paired: false });

		assert.equal(direct.status, 403);
		assert.equal(rig.envBytes().toString(), before);
	} finally { await rig.stop(); }
});

// ---- the app was closed in the middle (recover-switch, run before the chat opens) -----------------------------------------------------

test('recovery: closed after the setting was written but before the restart: the old model is still answering, so only the setting goes back (no restart)', async () => {
	const rig = await rigWith([NEW]);
	const before = rig.envBytes().toString();

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'new' })).status, 200); // ...and the app is gone here
		assert.notEqual(rig.envBytes().toString(), before);
		const fresh = rig.makeController();
		const answer = await fresh.run('recover-switch');

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(answer.committed, false);
		assert.equal(rig.envBytes().toString().includes('MODEL_FILE=old.gguf\n'), true);
		assert.equal(rig.starts().length, 1, 'the old model kept running: it was not restarted');
		assert.equal(rig.record().state, 'rolled-back');
		assert.equal(rig.record().reason, 'interrupted');
		assert.equal(fresh.partWanted('model'), true);
	} finally { await rig.stop(); }
});

test('recovery: closed while the new model was loading and it did load: the switch is finished (committed)', async () => {
	const rig = await rigWith([NEW]);

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'new' })).status, 200);
		await rig.controller.run('restart', { name: 'model', quiet: true }); // the restart the closed app had begun: the server now runs the NEW files
		await rig.waitHealthy();
		const fresh = rig.makeController();
		const answer = await fresh.run('recover-switch');

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(answer.committed, true);
		assert.equal(rig.record().state, 'done');
		assert.match(rig.env(), /MODEL_FILE=new\.gguf\n/);
	} finally { await rig.stop(); }
});

test('recovery: closed in the middle and nothing is running: rolled back and the old model is started', async () => {
	const rig = await rigWith([NEW]);

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'new' })).status, 200);
		for (const s of rig.starts()) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } }
		for (let i = 0; i < 100 && (await rig.health()) !== 0; i++) await new Promise((r) => setTimeout(r, 50));
		const fresh = rig.makeController();
		const answer = await fresh.run('recover-switch');

		assert.equal(answer.ok, true, JSON.stringify(answer));
		assert.equal(rig.record().state, 'rolled-back');
		assert.equal(last(rig.starts()).model, 'old.gguf');
		assert.equal(await rig.health(), 200);
	} finally { await rig.stop(); }
});

test('recovery: the surviving server dies while it is being waited for: it is not waited on for the whole time limit', async () => {
	const rig = await rigWith([{ id: 'stuck', label: 'Stuck model', file: 'stuck-never.gguf' }]);

	try {
		assert.equal((await rig.store('POST', '/api/models/switch', { id: 'stuck' })).status, 200);
		await rig.controller.run('restart', { name: 'model', quiet: true }); // the closed app had restarted it: the NEW files, loading for ever
		// The stuck server must be LISTENING (503 = loading) before recovery looks, and the one to kill is recorded now: on a slow machine recovery would otherwise see "down", roll back at once,
		// and the kill below would hit the OLD server (the CI flake of run 49189771735).
		for (let i = 0; i < 300 && (await rig.health()) !== 503; i++) await new Promise((r) => setTimeout(r, 50));
		assert.equal(await rig.health(), 503, 'the stuck server is up and loading');
		const stuck = rig.starts().find((s) => s.model === 'stuck-never.gguf');
		const fresh = rig.makeController({ modelSwitchTimes: { readyTimeoutMs: 25000, downGraceMs: 1000, pollMs: 100 } });
		const began = Date.now();
		const pending = fresh.run('recover-switch');

		await new Promise((r) => setTimeout(r, 700));
		process.kill(stuck.pid, 'SIGKILL');
		const answer = await pending;

		assert.equal(answer.rolledBack, true, JSON.stringify(answer));
		assert.ok(Date.now() - began < 15000, `gave up in ${Date.now() - began} ms, not at the 25 s limit`);
		assert.equal(rig.record().state, 'rolled-back');
		assert.equal(last(rig.starts()).model, 'old.gguf');
		assert.equal(await rig.health(), 200);
	} finally { await rig.stop(); }
});

test('recovery with nothing pending does nothing', async () => {
	const rig = await rigWith([NEW]);

	try {
		const answer = await rig.controller.run('recover-switch');

		assert.deepEqual(answer, { ok: true, pending: false });
		assert.equal(rig.starts().length, 1);
	} finally { await rig.stop(); }
});

test('what is said about a failed start follows the lines llama-server wrote, and nothing else', () => {
	const { reasonFromLog } = require('../services/model-switch');

	assert.equal(reasonFromLog("llama_model_load: error loading model: unknown model architecture: 'qwen9'"), 'too-new');
	assert.equal(reasonFromLog('error: unknown pre-tokenizer type: qwen4'), 'too-new');
	assert.equal(reasonFromLog('ggml_metal: failed to allocate buffer (out of memory)'), 'memory');
	assert.equal(reasonFromLog('gguf_init_from_file: invalid magic characters'), 'unreadable');
	assert.equal(reasonFromLog('main: server is listening on http://127.0.0.1:8123'), '');
	assert.equal(reasonFromLog(''), '');
});
