/**
 * One way to ask the desktop app's browser for something (window.desktop.browser.run), for the live page and for the tab strip beside it. It adds the chat the panel belongs to
 * (a download from the person's own tab is that chat's: desktop/browser/downloads.js) and turns a refusal into words. Nothing happens outside the desktop app.
 */
import { describeError } from './store-error.ts';

/** The chat on screen (its id), asked at every call. The panel sets it (a store that imported the chat list here would be a cycle: the chat list imports the panel). */
let chatNow: () => string | null = () => null;

export function useChat(fn: () => string | null) {
	chatNow = fn;
}

/** the desktop app's browser, looked up at each call (a page built before the bridge exists, or a test, sets it later) */
const bridge = () => (typeof window !== 'undefined' ? window.desktop?.browser : undefined);

/** the chat this panel last placed a page for: an undock takes back THAT chat's page, not the chat on screen when it is sent (the panel of the chat just left is closed after the switch) */
let dockedChat: string | null | undefined;

export async function browserCall(action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
	const browser = bridge();

	if (!browser) return { error: 'This works in the desktop app.', ok: false };

	try {
		const now = chatNow();
		// the desktop app ignores an undock for a chat that is not the open chat's
		const chat = action === 'undock' && dockedChat !== undefined ? dockedChat : now;

		if (action === 'dock') dockedChat = now;

		return await browser.run(action, { ...args, chat });
	} catch (error) {
		const text = describeError(error);

		return { error: /No handler/i.test(text) ? 'Quit the desktop app (Cmd+Q) and open it again to use this.' : text, ok: false };
	}
}
