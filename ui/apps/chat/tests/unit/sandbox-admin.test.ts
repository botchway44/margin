import { getSandboxStatus, resetSandbox, setSandboxMode } from '#lib/services/sandbox-admin.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('sandbox admin', () => {
	it('reads the status', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ dockerUp: true, mode: 'open', proxy: 'running', sandbox: 'running', workFolder: '/w', denied: [] }))));

		expect((await getSandboxStatus()).mode).toBe('open');
	});

	it('sends the mode and the reset as JSON posts', async () => {
		const f = vi.fn(async () => new Response('{}'));

		vi.stubGlobal('fetch', f);
		await setSandboxMode('allowlist');
		await resetSandbox();
		const calls = f.mock.calls.map((c) => c as unknown as [string, RequestInit]);

		expect(calls[0][0]).toContain('/api/sandbox/mode');
		expect(JSON.parse(String(calls[0][1].body))).toEqual({ mode: 'allowlist' });
		expect(calls[1][0]).toContain('/api/sandbox/reset');
		expect((calls[0][1].headers as Record<string, string>)['content-type']).toBe('application/json');
	});

	it('turns the store error into a readable message', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Docker is not running. Start OrbStack' }), { status: 503 })));

		await expect(resetSandbox()).rejects.toThrow('Docker is not running');
	});
});
