import { executeSandboxMachineTool } from '#lib/services/sandbox-machine.service.ts';
import {
	SANDBOX_RESULT_CHARS,
	buildSandboxMachineToolDefinitions,
	formatCheckResult,
	formatRunResult,
	shorten
} from '#lib/utils/sandbox-machine-tool.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('definitions', () => {
	it('offer run, check and reset, and say it cannot see the user files', () => {
		const defs = buildSandboxMachineToolDefinitions();

		expect(defs.map((d) => d.function.name)).toEqual(['sandbox_run', 'sandbox_check', 'sandbox_reset']);
		expect(defs[0].function.description).toContain("cannot see the user's files");
		expect(defs[0].function.description).toContain('background=true');
	});
});

describe('results stay short', () => {
	it('keeps the start and the end of long output and points at the log file', () => {
		const big = 'START' + 'x'.repeat(50_000) + 'THE-ERROR';
		const text = formatRunResult({ exitCode: 1, logFile: '/work/.runs/004.log', output: big, seconds: 2, totalChars: big.length });

		expect(text.length).toBeLessThan(SANDBOX_RESULT_CHARS + 400);
		expect(text).toContain('START');
		expect(text).toContain('THE-ERROR');
		expect(text).toContain('/work/.runs/004.log');
		expect(text).toContain('exit code 1');
	});

	it('shows short output whole and does not mention a log', () => {
		const text = formatRunResult({ exitCode: 0, logFile: '/work/.runs/001.log', output: '42', seconds: 0.3, totalChars: 2 });

		expect(text).toBe('exit code 0, 0.3 s\n42');
	});

	it('a background start is a one-line answer', () => {
		const text = formatRunResult({ background: true, job: 3, logFile: '/work/.runs/003.log', timeoutSeconds: 600 });

		expect(text).toContain('job 3');
		expect(text).toContain('sandbox_check');
		expect(text.length).toBeLessThan(250);
	});

	it('a check shows the state and only the end', () => {
		const text = formatCheckResult({ exitCode: null, job: 3, output: 'last lines', status: 'running', totalChars: 100000, logFile: '/work/.runs/003.log' });

		expect(text.split('\n')[0]).toBe('job 3: running');
		expect(text).toContain('/work/.runs/003.log');
	});

	it('shorten leaves short text alone', () => {
		expect(shorten('abc')).toBe('abc');
	});
});

describe('executeSandboxMachineTool', () => {
	const reply = (data: object, status = 200) => vi.fn(async () => new Response(JSON.stringify(data), { status }));

	it('asks the store to run the command with its time limit and background flag', async () => {
		const f = reply({ exitCode: 0, job: 1, logFile: '/work/.runs/001.log', output: 'hi', seconds: 1, totalChars: 2 });

		vi.stubGlobal('fetch', f);
		const out = await executeSandboxMachineTool('sandbox_run', { background: false, command: 'echo hi', timeout_seconds: 30 }, 'c1');
		const call = f.mock.calls[0] as unknown as [string, RequestInit];

		expect(call[0]).toContain('/api/sandbox/run');
		expect(JSON.parse(String(call[1].body))).toEqual({ background: false, command: 'echo hi', timeout: 30 });
		expect(out).toEqual({ content: 'exit code 0, 1 s\nhi', isError: false });
	});

	it('marks a non-zero exit as an error the model can see', async () => {
		vi.stubGlobal('fetch', reply({ exitCode: 2, job: 1, logFile: 'l', output: 'boom', seconds: 1, totalChars: 4 }));

		expect((await executeSandboxMachineTool('sandbox_run', { command: 'false' }, null)).isError).toBe(true);
	});

	it('turns "Docker is not running" into a readable tool error, not a crash', async () => {
		vi.stubGlobal('fetch', reply({ error: 'Docker is not running. Start OrbStack (open -a OrbStack) and try again.' }, 503));
		const out = await executeSandboxMachineTool('sandbox_run', { command: 'ls' }, null);

		expect(out.isError).toBe(true);
		expect(out.content).toContain('OrbStack');
	});

	it('survives the store being down', async () => {
		vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('fetch failed'))));
		const out = await executeSandboxMachineTool('sandbox_check', { job: 1 }, null);

		expect(out.isError).toBe(true);
		expect(out.content).toContain('fetch failed');
	});

	it('rejects an unknown tool name', async () => {
		expect((await executeSandboxMachineTool('sandbox_destroy', {}, null)).isError).toBe(true);
	});
});

describe('listing jobs', () => {
	it('shows each job in one line: state, age and what was run', () => {
		const text = formatCheckResult({
			jobs: [
				{ ageSeconds: 5, command: 'python3 train.py', exitCode: null, job: 3, logFile: '/work/.runs/003.log', status: 'running' },
				{ ageSeconds: 90, command: 'echo hi', exitCode: 0, job: 2, logFile: '/work/.runs/002.log', status: 'finished' }
			]
		});

		expect(text.split('\n')).toEqual(['job 3: running, 5 s ago: python3 train.py', 'job 2: finished, exit 0, 90 s ago: echo hi']);
		expect(formatCheckResult({ jobs: [] })).toBe('No sandbox jobs yet.');
	});

	it('sandbox_check with no job asks the store for the list, and with a job asks for that job', async () => {
		const f = vi.fn(async () => new Response(JSON.stringify({ jobs: [] }), { status: 200 }));

		vi.stubGlobal('fetch', f);
		await executeSandboxMachineTool('sandbox_check', {}, null);
		await executeSandboxMachineTool('sandbox_check', { job: 4, tail_lines: 10 }, null);

		const bodies = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));

		expect(bodies).toEqual([{}, { job: 4, tail: 10 }]);
	});

	it('does not require a job number in the definition', () => {
		const check = buildSandboxMachineToolDefinitions()[1].function;

		expect(check.parameters.required).toEqual([]);
	});
});
