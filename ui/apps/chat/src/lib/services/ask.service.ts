/**
 * Select and ask (docs/plans/select-and-ask.md 3.2): turns the words the person selected in the side panel into a card above the message box.
 * It never calls the model: the cards wait and the person presses Send. Logs hold the kind and where it came from, never a word, an address or a comment.
 */
import { ASK_REFUSAL_TEXT, ASK_SELECTION_REFUSAL } from '#lib/constants/ask.constants.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { createOnce } from '#lib/utils/ask/once.ts';
import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
import { itemFromFile, itemFromRange } from '#lib/utils/ask/place.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';
import { askRangeFromSelection } from '#lib/utils/selection/text-range.ts';
import { page } from '$app/state';
import { toast } from 'svelte-sonner';
import { logEvent } from './runlog';

/** Adds the selected words as a card in the chat on screen (or the new chat's). Returns whether it was added. */
export async function askAboutRange(range: AskRange): Promise<boolean> {
	const target = askTarget(chatIdOnPage(page.route.id, page.params.id), page.route.id);
	const result = askStore.add(target.key, itemFromRange(range, crypto.randomUUID()));

	if (!result.ok) {
		toast.info(ASK_REFUSAL_TEXT[result.reason]);

		return false;
	}

	// nothing is open to ask in: New chat opens (a history entry, so Back works) and the card waits in its box
	if (target.openNewChat) await conversationsStore.openNewChat();

	logEvent('ask.add', chatIdOnPage(page.route.id, page.params.id) ?? null, { from: range.from, kind: 'words' });

	return true;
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
export async function askAboutFile(file: { name: string; path: string; text: string; version?: string }): Promise<boolean> {
	const target = askTarget(chatIdOnPage(page.route.id, page.params.id), page.route.id);
	const result = askStore.add(target.key, itemFromFile(file, crypto.randomUUID()));

	if (!result.ok) {
		toast.info(ASK_REFUSAL_TEXT[result.reason]);

		return false;
	}

	if (target.openNewChat) await conversationsStore.openNewChat();

	logEvent('ask.add', chatIdOnPage(page.route.id, page.params.id) ?? null, { from: 'file', kind: 'file' });

	return true;
}
