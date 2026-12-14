/**
 * Select and ask (docs/plans/select-and-ask.md 3.2): turns the words the person selected in the side panel into a card above the message box.
 * It never calls the model: the cards wait and the person presses Send. Logs hold the kind and where it came from, never a word, an address or a comment.
 */
import { logEvent } from './runlog';
import { ASK_REFUSAL_TEXT, ASK_SELECTION_REFUSAL } from '#lib/constants/ask.constants.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import type { AskItem } from '#lib/types/index.ts';
import { createOnce } from '#lib/utils/ask/once.ts';
import { itemFromFile, itemFromRange } from '#lib/utils/ask/place.ts';
import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';
import { askRangeFromSelection } from '#lib/utils/selection/text-range.ts';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';

/**
 * Adds a selected thing as a card in the chat on screen (or the new chat's): over a cap the person is told in plain words and nothing is added. One path for
 * words, files and pictures. Returns whether it was added. Logs hold the kind and where it came from, never a word, an address, a comment or a picture.
 */
export async function addAskItem(item: AskItem): Promise<boolean> {
	const chatId = chatIdOnPage(page.route.id, page.params.id);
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

/** The key (⇧⌘A and the desktop menu item): asks about the current selection, or says why not. Returns false when there is no selection (the key is not ours then). */
export function askAboutSelection(): false | undefined {
	const found = askRangeFromSelection(window.getSelection());

	if (found.ok) {
		const taken = found.range;

		window.getSelection()?.removeAllRanges();
		void askAboutRange(taken);

		return undefined;
	}

	if (found.reason === 'empty') return false;

	if (sayOnce(found.reason)) toast.info(ASK_SELECTION_REFUSAL[found.reason]);

	return undefined;
}

/** The whole text file as one thing ("Ask about this file"): its words up to the quote cap, `cut` when it is longer. */
export function askAboutFile(file: { name: string; path: string; text: string; version?: string; from?: 'file' | 'docx' }): Promise<boolean> {
	return addAskItem(itemFromFile(file, crypto.randomUUID()));
}
