import { canReveal, revealable, revealInFinder, revealTarget } from '#lib/services/reveal.service.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CHAT = 'aaaaaaaa-1111-4111-8111-111111111111';

afterEach(() => {
	vi.unstubAllGlobals();
});

function desktop(reveal: (chat: string, path: string) => Promise<{ ok: boolean; error?: string }>): void {
	vi.stubGlobal('window', { desktop: { files: { reveal } } });
}

describe('revealTarget', () => {
	it('splits a chat file id into the chat and the path inside its folder', () => {
		expect(revealTarget(`@chat/${CHAT}/work/charts/a.png`)).toEqual({ chat: CHAT, path: 'work/charts/a.png' });
	});

	it('refuses a sandbox path, an absolute path, a bad chat id and an empty or too long path', () => {
		for (const open of ['work/a.png', '/etc/passwd', `@chat/${CHAT}`, `@chat/${CHAT}/`, '@chat//work/a', '@chat/../work/a', '@chat/a b/work/a', `@chat/${'x'.repeat(81)}/work/a`, `@chat/${CHAT}/${'x'.repeat(1025)}`, '']) {
			expect(revealTarget(open), open).toBeNull();
		}
	});
});

describe('canReveal', () => {
	it('is off in a plain browser (no desktop bridge) and on with the desktop files bridge', () => {
		vi.stubGlobal('window', {});
		expect(canReveal()).toBe(false);
		expect(revealable(`@chat/${CHAT}/work/a.md`)).toBe(false);
		vi.stubGlobal('window', { desktop: { isDesktop: true } });
		expect(canReveal()).toBe(false);
		desktop(async () => ({ ok: true }));
		expect(canReveal()).toBe(true);
		expect(revealable(`@chat/${CHAT}/work/a.md`)).toBe(true);
		expect(revealable('work/a.md')).toBe(false); // a sandbox path gets no button
	});
});

describe('revealInFinder', () => {
	it('sends the chat id and the relative path, never anything else', async () => {
		const reveal = vi.fn(async () => ({ ok: true }));

		desktop(reveal);
		expect(await revealInFinder(`@chat/${CHAT}/work/a.md`)).toBeNull();
		expect(reveal).toHaveBeenCalledExactlyOnceWith(CHAT, 'work/a.md');
	});

	it("says the desktop app's own words when it fails, and a plain line when it cannot be asked or throws", async () => {
		desktop(async () => ({ error: 'That file is not there any more.', ok: false }));
		expect(await revealInFinder(`@chat/${CHAT}/work/a.md`)).toBe('That file is not there any more.');
		desktop(async () => ({ ok: false }));
		expect(await revealInFinder(`@chat/${CHAT}/work/a.md`)).toBe('That could not be shown in Finder.');
		desktop(async () => {
			throw new Error('ipc closed');
		});
		expect(await revealInFinder(`@chat/${CHAT}/work/a.md`)).toBe('That could not be shown in Finder.');
		vi.stubGlobal('window', {});
		expect(await revealInFinder(`@chat/${CHAT}/work/a.md`)).toBe('That could not be shown in Finder.');
		desktop(async () => ({ ok: true }));
		expect(await revealInFinder('/etc/passwd')).toBe('That could not be shown in Finder.');
	});
});
