/**
 * Pick sections on the live page (docs/plans/pick-on-live-page.md): the calls to the desktop app's pick layer and the cards they make. The page is a stranger:
 * every answer is read again (utils/ask/pick.ts), a page with a password box gives nothing, and nothing is sent to the model (the card waits above the message box).
 * The comment is typed in Margin's own bar and passed here; it never comes from the page. Logs hold the kind only.
 */
import { addAskItem } from '#lib/services/ask.service.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import type { BrowserBridge } from '#lib/utils/annotate/browser-surface.ts';
import { itemFromPick, itemFromWholePage, leftOutText, PICK_REFUSAL_TEXT, type PickRefusal, readPicked, wholePartialText } from '#lib/utils/ask/pick.ts';
import { toast } from 'svelte-sonner';

export type PickOutcome = 'added' | 'not-added' | PickRefusal;

/** Adds a card without the comment box opening by itself (the person is typing in the pick bar). */
function addQuietly(item: Parameters<typeof addAskItem>[0]): Promise<boolean> {
	const added = addAskItem(item);

	askStore.settle(); // the card was put in the list synchronously: its comment popover must not open over the bar
	askStore.opened = null;

	return added;
}

/** The pending pick becomes a card, with the comment typed in the bar (may be empty). */
export async function commitPick(bridge: BrowserBridge, id: string, comment: string): Promise<PickOutcome> {
	const read = readPicked(await bridge.run('pickCommit', { id }));

	if (!read.ok) {
		toast.info(PICK_REFUSAL_TEXT[read.reason]);

		return read.reason;
	}

	return (await addQuietly(itemFromPick(read.picked, id, comment))) ? 'added' : 'not-added';
}

/** "This whole page": the page's visible words, as a text card. */
export async function addWholePage(bridge: BrowserBridge): Promise<PickOutcome> {
	const read = readPicked(await bridge.run('pickWhole'));

	if (!read.ok) {
		if (read.reason !== 'password') toast.info(PICK_REFUSAL_TEXT[read.reason]);

		return read.reason;
	}

	const added = await addAskItem(itemFromWholePage(read.picked, crypto.randomUUID()));

	// better cut and checked than whole and unchecked: say how far it was checked
	if (added && read.picked.partial) toast.info(wholePartialText(read.picked.checkedHeight ?? 0));
	else if (added && (read.picked.leftOut ?? 0) > 0) toast.info(leftOutText(read.picked.leftOut ?? 0));

	return added ? 'added' : 'not-added';
}
