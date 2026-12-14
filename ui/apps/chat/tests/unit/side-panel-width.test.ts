import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('side panel width', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('keeps the chat at least 360px wide next to the 280px sidebar', () => {
		vi.stubGlobal('window', { innerWidth: 1440 });
		expect(sidePanel.clamp(900)).toBe(800); // 1440 - 280 - 360
		expect(sidePanel.clamp(500)).toBe(500);
	});

	it('never goes below 320px, even in a small window', () => {
		vi.stubGlobal('window', { innerWidth: 800 });
		expect(sidePanel.clamp(900)).toBe(320);
		expect(sidePanel.clamp(100)).toBe(320);
	});

	it('is at most 1200px in a huge window', () => {
		vi.stubGlobal('window', { innerWidth: 3000 });
		expect(sidePanel.clamp(2000)).toBe(1200);
	});

	it('widens to nearly the whole window with Maximize and returns to the width it had', () => {
		vi.stubGlobal('window', { innerWidth: 1024 });
		sidePanel.resize(400);
		sidePanel.toggleMaximize();
		expect(sidePanel.maximized).toBe(true);
		expect(sidePanel.clamp(sidePanel.width)).toBe(744); // 1024 - 280
		sidePanel.toggleMaximize();
		expect(sidePanel.maximized).toBe(false);
		expect(sidePanel.width).toBe(384); // back to 400, held to what a 1024 window allows (1024 - 280 - 360)
	});

	it('a drag after Maximize leaves the maximized state', () => {
		vi.stubGlobal('window', { innerWidth: 1440 });
		sidePanel.toggleMaximize();
		sidePanel.resize(500);
		expect(sidePanel.maximized).toBe(false);
		expect(sidePanel.width).toBe(500);
	});

	it('opens closed', () => {
		expect(sidePanel.isOpen).toBe(false);
	});
});

describe('a chat picture opened in the panel', () => {
	it("belongs to its chat: chat A's picture is gone when chat B is shown, and stays while A is", () => {
		sidePanel.openDoc({ chat: 'chat-a', kind: 'image', name: 'photo.png', url: 'data:image/png;base64,AAAA' });
		sidePanel.showingChat('chat-a');
		expect(sidePanel.doc?.name).toBe('photo.png');
		sidePanel.showingChat('chat-b');
		expect(sidePanel.doc).toBeNull();
	});

	const draft = () => sidePanel.openDoc({ chat: '__new_chat__', kind: 'image', name: 'photo.png', url: 'data:image/png;base64,AAAA' });

	it('a picture opened on the new-chat page goes, by id, to the chat the first message makes', () => {
		draft();
		sidePanel.draftSending();
		// the page re-runs while the chat is being made: still the draft
		sidePanel.showingChat('__new_chat__');
		expect(sidePanel.doc?.chat).toBe('__new_chat__');
		sidePanel.draftBecame('chat-new');
		sidePanel.showingChat('chat-new');
		expect(sidePanel.doc).toMatchObject({ chat: 'chat-new', name: 'photo.png' });
		sidePanel.showingChat('chat-other');
		expect(sidePanel.doc).toBeNull();
	});

	it('the person opens chat B while the first message is still being made: the picture never lands in B, nor in the new chat', () => {
		draft();
		sidePanel.draftSending();
		sidePanel.showingChat('chat-b');
		expect(sidePanel.doc).toBeNull();
		sidePanel.draftBecame('chat-new');
		expect(sidePanel.doc).toBeNull();
	});

	it('a send that fails leaves nothing waiting: a later chat made from elsewhere does not take the picture', () => {
		draft();
		sidePanel.draftSending();
		sidePanel.draftSettled();
		sidePanel.draftBecame('chat-elsewhere');
		expect(sidePanel.doc?.chat).toBe('__new_chat__');
		sidePanel.showingChat('chat-x');
		expect(sidePanel.doc).toBeNull();
	});

	it('with no send, a chat made does not take a picture from the draft', () => {
		draft();
		sidePanel.draftBecame('chat-new');
		expect(sidePanel.doc?.chat).toBe('__new_chat__');
	});
});
