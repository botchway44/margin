import { engineAction, getRuntime, parseRuntime, runtimeAct, type RuntimeStatus } from '#lib/services/runtime.service.ts';
import { progressPercent, runtimeRowStatus, screenFor, sizeLine } from '#lib/utils/runtime-screen.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

const base = {
	state: 'needs-install',
	engine: null,
	message: 'Margin needs a container engine.',
	canInstall: true,
	managed: { installed: false, running: false },
	progress: null,
	checks: [],
	estimate: { downloadMB: 991, minutes: 5, diskGB: 4 },
	found: [],
	error: null
};

function status(over: Record<string, unknown> = {}): RuntimeStatus {
	const parsed = parseRuntime({ ...base, ...over });

	if (!parsed) throw new Error('fixture did not parse');

	return parsed;
}

describe('parseRuntime', () => {
	it('reads the store reply', () => {
		const s = status({ state: 'ready', engine: { name: 'OrbStack', kind: 'external', path: '/x' } });

		expect(s.state).toBe('ready');
		expect(s.engine?.name).toBe('OrbStack');
		expect(s.estimate.downloadMB).toBe(991);
	});

	it('refuses anything that is not the expected shape instead of guessing', () => {
		expect(parseRuntime(null)).toBeNull();
		expect(parseRuntime({ state: 'exploded' })).toBeNull();
		expect(parseRuntime({ ...base, estimate: 3 })).toBeNull();
	});
});

describe('screenFor: one question per screen', () => {
	it('shows skeletons until the store answers, an error when it cannot', () => {
		expect(screenFor(null, false, 'why')).toBe('loading');
		expect(screenFor(null, true, 'why')).toBe('error');
	});

	it('walks why, then size, when there is nothing to use and the person has not agreed yet', () => {
		expect(screenFor(status(), false, 'why')).toBe('why');
		expect(screenFor(status(), false, 'size')).toBe('size');
	});

	it('shows progress while installing, whatever step was open', () => {
		expect(screenFor(status({ state: 'installing' }), false, 'why')).toBe('installing');
	});

	it('tells an unsafe engine apart from a missing one', () => {
		expect(screenFor(status({ state: 'failed-selftest', engine: { name: 'Colima', kind: 'external', path: '/c' } }), false, 'why')).toBe('unsafe');
		expect(screenFor(status({ state: 'not-found', canInstall: false }), false, 'why')).toBe('missing');
	});

	it('says the install failed when the last try left an error, then offers to try again', () => {
		expect(screenFor(status({ error: 'The engine did not start.' }), false, 'why')).toBe('install-failed');
	});

	it('is ready when an engine passed, and removal is its own screen', () => {
		const ready = status({ state: 'ready', engine: { name: 'Margin', kind: 'managed', path: '/m' }, managed: { installed: true, running: false } });

		expect(screenFor(ready, false, 'why')).toBe('ready');
		expect(screenFor(ready, false, 'remove')).toBe('remove');
	});

	it('asks nothing while the engine is still being looked at', () => {
		expect(screenFor(status({ state: 'starting' }), false, 'why')).toBe('checking');
	});
});

describe('wording', () => {
	it('writes the size in words', () => {
		expect(sizeLine(status().estimate)).toBe('About 1 GB to download and about 4 GB of disk. Around 5 minutes on a good line.');
	});

	it('turns progress into a whole percent, and nothing when the size is unknown', () => {
		expect(progressPercent({ step: 'download-image', label: 'x', done: 50, total: 200, fraction: 0.25 })).toBe(25);
		expect(progressPercent({ step: 'start', label: 'x', done: 0, total: 0, fraction: null })).toBeNull();
	});

	it('offers the actions each screen needs and no others', () => {
		expect(engineAction(status({ state: 'ready', engine: { name: 'OrbStack', kind: 'external', path: '/x' } })).canRemove).toBe(false);
		expect(engineAction(status({ state: 'ready', engine: { name: 'Margin', kind: 'managed', path: '/m' }, managed: { installed: true, running: true } })).canStop).toBe(true);
	});
});

describe('the Home row', () => {
	it('says what to do in a word, and red only for an unsafe engine', () => {
		expect(runtimeRowStatus(null).text).toBe('Checking...');
		expect(runtimeRowStatus(status()).text).toBe('Set up');
		expect(runtimeRowStatus(status({ state: 'ready', engine: { name: 'OrbStack', kind: 'external', path: '/x' } }))).toEqual({ text: 'OrbStack', tone: 'good' });
		expect(runtimeRowStatus(status({ state: 'failed-selftest' })).tone).toBe('bad');
		expect(runtimeRowStatus(status({ state: 'installing' })).tone).not.toBe('bad');
	});
});

describe('talking to the store', () => {
	function fakeStore(reply: unknown, ok = true) {
		const calls: { body?: string; headers: Record<string, string>; method: string; url: string }[] = [];

		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: { body?: string; headers?: Record<string, string>; method?: string }) => {
				if (url.endsWith('/api/ui-token')) return Response.json({ token: 'page-token' });

				calls.push({ body: init?.body, headers: init?.headers ?? {}, method: init?.method ?? 'GET', url: url.replace(/^.*\/api/, '/api') });

				return Response.json(reply, { status: ok ? 200 : 400 });
			})
		);

		return calls;
	}

	it('reads the status', async () => {
		fakeStore(base);

		expect((await getRuntime())?.state).toBe('needs-install');
	});

	it('install sends the explicit yes and the page token', async () => {
		const calls = fakeStore({ ok: true, ...base });

		await runtimeAct('install');

		expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/runtime/install' });
		expect(JSON.parse(calls[0].body ?? '{}')).toEqual({ confirm: true });
		expect(calls[0].headers['x-margin-ui']).toBe('page-token');
	});

	it('check does not claim consent it was not given', async () => {
		const calls = fakeStore({ ok: true, ...base });

		await runtimeAct('check');

		expect(JSON.parse(calls[0].body ?? '{}')).toEqual({});
	});

	it('shows the store reason, never a bare code, when an action fails', async () => {
		fakeStore({ error: 'The engine did not start: no space left' }, false);

		await expect(runtimeAct('start')).rejects.toThrow('The engine did not start: no space left');
	});
});
