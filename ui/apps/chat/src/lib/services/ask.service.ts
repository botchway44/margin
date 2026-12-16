/**
 * Select and ask (docs/plans/select-and-ask.md 3.2): turns the words the person selected in the side panel into a card above the message box.
 * It never calls the model: the cards wait and the person presses Send. Logs hold the kind and where it came from, never a word, an address or a comment.
 */
import { logEvent } from './runlog';
import { ASK_REFUSAL_TEXT, ASK_SELECTION_REFUSAL } from '#lib/constants/ask.constants.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { askFloat, unionRect } from '#lib/stores/ask-float.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import type { AskItem } from '#lib/types/index.ts';
import { type EdgeRect, textRects } from '#lib/utils/ask/line-rects.ts';
import { createOnce } from '#lib/utils/ask/once.ts';
import { itemFromFile, itemFromRange } from '#lib/utils/ask/place.ts';
import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
import { askAboutBoardShapes } from '#lib/utils/board/board-ask-key.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';
import { askRangeFromSelection } from '#lib/utils/selection/text-range.ts';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';

/**
 * Adds a selected thing as a card in the chat on screen (or the new chat's): over a cap the person is told in plain words and nothing is added. One path for
 * words, files and pictures. Returns whether it was added. Logs hold the kind and where it came from, never a word, an address, a comment or a picture.
 */
export async function addAskItem(item: AskItem, chat?: string): Promise<boolean> {
	// `chat`: the card belongs to that chat (the whiteboard's Get feedback: the board's own chat), not to whatever the page shows
	const chatId = chat ?? chatIdOnPage(page.route.id, page.params.id);
	const target = askTarget(chatId, page.route.id);
	const result = askStore.add(target.key, item);

	if (!result.ok) {
		toast.info(ASK_REFUSAL_TEXT[result.reason]);

		return false;
	}

	// nothing is open to ask in: New chat opens (a history entry, so Back works) and the card waits in its box
	if (target.openNewChat) await conversationsStore.openNewChat();

	logEvent('ask.add', chatId ?? null, { from: item.source.from, kind: item.kind });

	return true;
}

/** The key the cards of the chat on screen are kept under (the same one addAskItem uses). */
export function currentAskKey(): string {
	return askTarget(chatIdOnPage(page.route.id, page.params.id), page.route.id).key;
}

/** Adds the selected words as a card in the chat on screen (or the new chat's). Returns whether it was added. */
export function askAboutRange(range: AskRange): Promise<boolean> {
	return addAskItem(itemFromRange(range, crypto.randomUUID()));
}

const sayOnce = createOnce(600);

/**
 * Offers a selected thing for a comment (docs/plans/floating-ask-input.md 2): the small popover opens at `anchor`, and the card is added only when the person
 * presses Enter or the check (an empty comment is fine). Nothing is sent. Returns true: it was offered.
 */
export function proposeAskItem(item: AskItem, where: { anchor: () => EdgeRect | null; boxes?: () => EdgeRect[]; chat?: string; onadded?: (id: string) => void; restore?: () => void }): boolean {
	askFloat.show({ ...where, item, kind: 'new', opener: document.activeElement instanceof HTMLElement ? document.activeElement : null });

	return true;
}

/** The key (⇧⌘A, the pill and the desktop menu item): offers the current selection for a comment, or says why not. Returns false when there is no selection (the key is not ours then). */
export function askAboutSelection(): false | undefined {
	const selection = window.getSelection();
	const found = askRangeFromSelection(selection);

	if (found.ok && selection && selection.rangeCount > 0) {
		// the live selection goes (the popover draws the pending words itself, and its field takes the focus); Esc puts it back
		const dom = selection.getRangeAt(0).cloneRange();

		selection.removeAllRanges();
		proposeAskItem(itemFromRange(found.range, crypto.randomUUID()), {
			anchor: () => unionRect(textRects(dom)),
			boxes: () => textRects(dom),
			restore: () => {
				selection.removeAllRanges();
				selection.addRange(dom);
			}
		});

		return undefined;
	}

	if (found.ok) return false;

	// no words are selected: the open whiteboard's selected shapes are what is asked about (words always come first, so selected words are never dropped for shapes)
	if (found.reason === 'empty') return askAboutBoardShapes() ? undefined : false;

	if (sayOnce(found.reason)) toast.info(ASK_SELECTION_REFUSAL[found.reason]);

	return undefined;
}

/** The whole text file as one thing ("Ask about this file"): its words up to the quote cap, `cut` when it is longer. */
export function askAboutFile(file: { name: string; path: string; text: string; version?: string; from?: 'file' | 'docx' }): Promise<boolean> {
	return addAskItem(itemFromFile(file, crypto.randomUUID()));
}
