/**
 * Select and ask on the live browser (docs/plans/select-and-ask.md 3.8). Three ways in for words (the right-click item, the Ask menu, Shift+Cmd+A with the page
 * focused), all arriving here as the desktop app's one answer; an area, a drawing or the whole page goes through the shared picture service with the words under
 * it asked of the page. A page is a stranger: the answer is checked again (utils/ask/web.ts), a page with a password box gives nothing, and nothing is sent to the
 * model (the card waits above the message box). Logs hold the kind only, never a word or an address.
 */
import { addAskItem } from '#lib/services/ask.service.ts';
import { isOlderAppError, OLDER_APP_TEXT, type BrowserBridge, type BrowserSize } from '#lib/utils/annotate/browser-surface.ts';
import type { AskBox } from '#lib/types/index.ts';
import type { PictureWords } from '#lib/utils/ask/picture-item.ts';
import { boxWordsRequest, itemFromWebWords, readBoxWords, readWebWords, WEB_REFUSAL_TEXT, type WebRefusal } from '#lib/utils/ask/web.ts';
import { toast } from 'svelte-sonner';

/** The words a page gave (the desktop app's answer), as a card; or the reason there is none, said in one line unless `say` is false. */
export async function askWebWords(reply: object, say = true): Promise<'added' | 'not-added' | WebRefusal> {
	const read = readWebWords(reply);

	if (!read.ok) {
		if (say) toast.info(WEB_REFUSAL_TEXT[read.reason]);

		return read.reason;
	}

	// over a cap addAskItem says so itself
	return (await addAskItem(itemFromWebWords(read.words, crypto.randomUUID()))) ? 'added' : 'not-added';
}

/** "Selected words" in the Ask menu: asks the desktop app for what is selected on the live page, then the same path as the right-click item and the key. */
export async function askSelectedWords(bridge: BrowserBridge): Promise<'added' | 'not-added' | WebRefusal> {
	const reply = await bridge.run('askSelection');

	// an older desktop app has no such action: say what to do, not the code word
	if (reply.ok !== true && typeof reply.reason !== 'string') {
		const error = typeof reply.error === 'string' ? reply.error : '';

		// the desktop app's error text is written for the model; the person gets our own words
		// one toast with a fixed id: repeated tries replace it instead of stacking
		toast.info(isOlderAppError(error) ? OLDER_APP_TEXT : WEB_REFUSAL_TEXT.failed, { id: 'older-app' });

		return 'failed';
	}

	return askWebWords(reply, false);
}

/**
 * The words under a box of the frozen picture, asked of the page now (a password box that appeared since the picture was taken still wins). Null when the Ask is
 * refused (the person is told in one line); words of '' are fine (a picture of an empty part of the page).
 */
export function wordsUnderBox(bridge: BrowserBridge, tab: number, size: BrowserSize, on: { password: () => void; changed: () => void }): (box: AskBox) => Promise<PictureWords | null> {
	return async (box) => {
		const read = readBoxWords(await bridge.run('marksContext', { ...boxWordsRequest(box, size, tab) }));

		if (read.ok) return { cut: read.cut, text: read.text };

		if (read.reason === 'password') on.password();

		if (read.reason === 'changed') on.changed();

		toast.info(WEB_REFUSAL_TEXT[read.reason]);

		return null;
	};
}
