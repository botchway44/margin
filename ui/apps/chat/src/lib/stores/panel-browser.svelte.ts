/**
 * The browser pages of the chat on screen, as the tab strip and the live page both need them (docs/plans/panel-tabs.md). The desktop app owns the pages
 * (desktop/browser/chat-tabs.js); this reads its list now and then while the panel is open, and tells it what the person did (open, show, close).
 * Every change the person makes bumps `generation`, so an answer that was asked for before it (it would say the old state) is dropped, never shown.
 */
import { browserCall } from '#lib/services/browser-call.ts';

export interface BrowserPage {
	tab: number;
	url: string;
	title: string;
}

const POLL_MS = 1500;

class PanelBrowser {
	/** the desktop app's tab on show, or null */
	active = $state<number | null>(null);
	canBack = $state(false);
	canForward = $state(false);
	/** why the last ask failed, in words (shown in the live page's bar) */
	error = $state('');
	/** a blank page was just opened: the live page puts the cursor in its address box, then clears this */
	focusAddress = $state(false);
	/** a list was read at least once for this chat: before that the strip holds only the places kept from before */
	loaded = $state(false);
	tabs = $state<BrowserPage[]>([]);
	private chat: string | null = null;
	private generation = 0;
	/** told after every list read, for the strip to match its tabs to */
	private listeners = new Set<(tabs: BrowserPage[], active: number | null) => void>();

	get current(): BrowserPage | undefined {
		return this.tabs.find((t) => t.tab === this.active);
	}

	close(tab: number) {
		return this.act('close', { tab });
	}

	/** The browser was asked for with none open: the desktop app's list is read first (the agent may have opened one), and a blank page is made only when there is still none. */
	async ensure(): Promise<void> {
		// a list that could not be read (or was for another chat) says nothing: no blank page is made on a guess
		if ((await this.refresh()) && this.tabs.length === 0) await this.open();
	}

	go(url: string) {
		return this.act('go', { url });
	}

	/** Called for every list read (and removed by the function it returns). */
	listen(fn: (tabs: BrowserPage[], active: number | null) => void): () => void {
		this.listeners.add(fn);

		return () => this.listeners.delete(fn);
	}

	nav(to: 'back' | 'forward' | 'reload') {
		return this.act('nav', { to });
	}

	/** A new page. A blank one asks the live page to put the cursor in the address box. */
	async open(url = 'about:blank'): Promise<Record<string, unknown>> {
		const reply = await this.act('open', { url });

		if (url === 'about:blank' && reply.ok === true) this.focusAddress = true;

		return reply;
	}

	/** Reads the desktop app's list. True when it was taken (false: it failed, or was for another chat, or was overtaken by something the person did). */
	async refresh(): Promise<boolean> {
		const asked = this.generation;
		const reply = await browserCall('tabs');

		// the person changed something, or went to another chat, after this was asked: its answer is old
		if (asked !== this.generation) return false;

		if (reply.ok !== true) {
			this.error = String(reply.error ?? '');

			return false;
		}

		// the desktop app says which chat the list is for: one read while a chat was changing is not this chat's (an older desktop app does not say: it is trusted)
		// (a page that is no chat, the new-chat page or Home, takes the list of whatever chat the desktop app has open, as it always did)
		if ('chat' in reply && this.chat !== null && reply.chat !== this.chat) return false;

		this.error = '';
		this.tabs = Array.isArray(reply.tabs) ? reply.tabs.flatMap((t) => (typeof t === 'object' && t !== null && 'tab' in t ? [{ tab: Number(t.tab), title: 'title' in t ? String(t.title) : '', url: 'url' in t ? String(t.url) : '' }] : [])) : [];
		this.active = typeof reply.active === 'number' ? reply.active : null;
		this.canBack = reply.canGoBack === true;
		this.canForward = reply.canGoForward === true;
		this.loaded = true;

		for (const fn of this.listeners) fn(this.tabs, this.active);

		return true;
	}

	/** The draft chat's first message made a chat: the desktop app moved the pages to it, and this follows (nothing is cleared). */
	rename(chat: string) {
		this.chat = chat;
	}

	/** The chat on screen changed: what was read for the old one is not this one's. */
	reset(chat: string | null) {
		if (chat === this.chat) return;

		this.chat = chat;
		this.generation++;
		this.tabs = [];
		this.active = null;
		this.loaded = false;
		this.canBack = false;
		this.canForward = false;
	}

	show(tab: number) {
		return this.act('show-tab', { tab });
	}

	/** Polls while the panel is open; the returned function stops it. */
	watch(): () => void {
		void this.refresh();

		const timer = setInterval(() => void this.refresh(), POLL_MS);

		return () => clearInterval(timer);
	}

	/** Does what the person asked on the desktop app, then reads the list again (an older answer still in flight is dropped). */
	private async act(action: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
		this.generation++;

		const reply = await browserCall(action, args);

		await this.refresh();

		return reply;
	}
}

export const panelBrowser = new PanelBrowser();
