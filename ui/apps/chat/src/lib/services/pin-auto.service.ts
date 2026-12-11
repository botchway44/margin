/**
 * Pin as we go (docs/plans/pins.md section 6, slice P4): after each reply the latest turn goes to the store, whose code rules pin what is worth keeping
 * (a lasting fact or rule the person stated, a corrected value, an error code, a saved file). Every pin is shown at once as one quiet line under the
 * reply (Pinned: ... · Undo): not a chat message, never in the prompt. Nothing here decides what to pin; it sends, shows and undoes. Never throws: a
 * failed read of the pins must not disturb the chat.
 */
import { observeReply, readAutoOn, removePin, setAutoOn } from './pins.service';
import { logEvent } from './runlog';
import { describeError } from './store-error';
import { conversationsStore } from '#lib/stores/index.ts';
import { pinLine } from '#lib/stores/pin-line.svelte.ts';
import { turnMessages } from '#lib/utils/pin-auto.ts';
import { toast } from 'svelte-sonner';

/** The reply of `conv` is done: let the rules read it. Runs only for the chat that is open (the messages are the open chat's). */
export async function pinAsWeGo(conv: string): Promise<void> {
	if (conversationsStore.activeConversation?.id !== conv) return;

	// a scheduled run's chat is a job's record, not a talk with the person: no pins are made there as it goes
	if (conversationsStore.activeConversation?.scheduledRun) return;

	try {
		const turn = turnMessages(conversationsStore.branchForCounts);

		if (!turn.length) return;

		const outcome = await observeReply(conv, turn);

		if (!outcome.items.length && !outcome.full.length) {
			// nothing was pinned, but an outside writer was asked: the person's words left this computer, so say so (a plain note, not an error)
			if (outcome.external)
				toast.info(
					`Margin sent your last message to ${outcome.external} to look for something to pin. Nothing was pinned.`
				);

			return;
		}

		logEvent('pin.changed', conv, { count: outcome.items.length, how: 'auto' });

		if (conversationsStore.activeConversation?.id !== conv) return; // the person went to another chat meanwhile: the pins are made, the line is not shown there

		const first = outcome.items[0];

		pinLine.show({
			auto: {
				...(outcome.external ? { external: outcome.external } : {}),
				full: outcome.full,
				items: outcome.items,
				moved: outcome.moved
			},
			conv,
			id: first?.id ?? null,
			kind: 'auto',
			msg: outcome.items.length === 1 ? (first?.msg ?? null) : null,
			note: null,
			text: first?.text ?? outcome.full[0] ?? '',
			url: null
		});
	} catch (error) {
		console.warn('Pin as we go failed:', error); // quiet on purpose: nothing was pinned, and the next reply tries again
	}
}

/** Undo on the line: takes every pin of that reply out (the store keeps them as history and never offers them again). */
export async function undoAutoLine(): Promise<void> {
	const line = pinLine.line;

	if (!line?.auto?.items.length) return;

	try {
		for (const item of line.auto.items) await removePin(line.conv, item.id);

		logEvent('pin.changed', line.conv, { count: line.auto.items.length, how: 'auto-undo' });
		pinLine.show({
			conv: line.conv,
			id: null,
			kind: 'removed',
			msg: null,
			note: null,
			text: line.text,
			url: null
		});
	} catch (error) {
		toast.error(describeError(error));
	}
}

/** `/autopins [on|off]`: shows or sets the chat's switch. With no word it flips it. */
export async function autoPinsCommand(argument: string): Promise<void> {
	const conv = conversationsStore.activeConversation?.id;

	if (!conv) {
		toast.info('Open a chat first. Pinning as we go is set for each chat.');

		return;
	}

	const word = argument.trim().toLowerCase();

	if (word && word !== 'on' && word !== 'off') {
		toast.info('Say /autopins on or /autopins off.');

		return;
	}

	try {
		const on = word ? word === 'on' : !(await readAutoOn(conv));
		const now = await setAutoOn(conv, on);

		toast.info(
			now
				? 'Pin as we go is on for this chat. Margin pins what you state as lasting, with Undo each time.'
				: 'Pin as we go is off for this chat. Your own pins are not affected.'
		);
	} catch (error) {
		toast.error(describeError(error));
	}
}
