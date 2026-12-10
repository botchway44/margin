/**
 * Pin by hand from the chat (docs/plans/pins.md section 4): selected words in a message, a tool result or a run step; a whole message; words seen in the
 * app's Browser. Each builds a pin (utils/selection/pin-ref.ts), sends it through the pins service (the store is the one writer and the one that checks
 * the caps), and shows the line under the chat with Undo and Go to message (stores/pin-line.svelte.ts). Nothing here pins by itself: every pin starts
 * from a press by the person.
 */
import { addHandPin, removePin } from './pins.service';
import { RouterService } from './router.service';
import { logEvent } from './runlog';
import { describeError } from './store-error';
import { conversationsStore } from '#lib/stores/index.ts';
import { pinLine } from '#lib/stores/pin-line.svelte.ts';
import { goto } from '#lib/utils/navigation.ts';
import {
	buildMessagePin,
	buildRangePin,
	buildWebPin,
	type BuiltPin
} from '#lib/utils/selection/pin-ref.ts';
import { shortenedNote } from '#lib/utils/selection/pin-spec.ts';
import type { PinRange } from '#lib/utils/selection/text-range.ts';
import { toast } from 'svelte-sonner';

const LANDED_MS = 2500;

/** Sends a built pin to the chat now open; the line says what happened. Returns whether a pin was made. */
async function send(built: BuiltPin, msg: string | null, url: string | null): Promise<boolean> {
	if (!built.ok) {
		toast.info(built.reason);

		return false;
	}

	const conv = conversationsStore.activeConversation?.id;

	if (!conv) {
		toast.info('Open a chat first. A pin belongs to one chat.');

		return false;
	}

	try {
		const added = await addHandPin(conv, built.spec);

		logEvent('pin.changed', conv, {
			count: added.view.pins.length,
			from: built.spec.from,
			how: 'hand'
		});
		pinLine.show({
			conv,
			id: added.pin?.id ?? null,
			kind: added.outcome === 'added' ? 'added' : 'duplicate',
			msg,
			note: built.shortened ? shortenedNote(built.shortened) : null,
			text: built.spec.text,
			url
		});

		return true;
	} catch (error) {
		toast.error(describeError(error)); // the store says why in plain words (a full list, too long)

		return false;
	}
}

const runOf = () => conversationsStore.activeConversation?.scheduledRun?.run ?? null;

/** Pin the words that were selected (the helper already checked they are in one part). */
export function pinRange(range: PinRange): Promise<boolean> {
	return send(buildRangePin(range, runOf()), range.msg, null);
}

/** Pin a whole message's words. */
export function pinMessageText(
	msg: string,
	from: 'you' | 'assistant',
	text: string
): Promise<boolean> {
	return send(buildMessagePin(msg, from, text), msg, null);
}

/** Pin words the person selected on a web page in the app's Browser: only those words, with the page's address and title. */
export function pinWebWords(selected: string, url: string, title: string): Promise<boolean> {
	return send(buildWebPin(selected, url, title), null, url);
}

/** Undo on the line: the pin goes (the store keeps it as history, so it can still be restored). */
export async function undoPinLine(): Promise<void> {
	const line = pinLine.line;

	if (!line?.id) return;

	try {
		await removePin(line.conv, line.id);
		logEvent('pin.changed', line.conv, { how: 'undo' });
		pinLine.show({ ...line, id: null, kind: 'removed' });
	} catch (error) {
		toast.error(describeError(error));
	}
}

/** Open the message a pin came from and bring it into view with a short highlight. */
export async function goToMessage(conv: string, msg: string): Promise<boolean> {
	if (conversationsStore.activeConversation?.id !== conv) {
		await goto(RouterService.chat(conv));
	}

	// The chat may still be gliding to its end (it follows new rows while the reader is at the bottom) and a row far above is mounted only when it comes near
	// the window, so the scroll is repeated until the message itself is in view.
	let reached = false;

	for (let tries = 0; tries < 40; tries++) {
		// The message may be above the window the chat holds (a long chat is read a page at a time): once the chat is open, read older pages until it is held
		if (
			!reached &&
			conversationsStore.activeConversation?.id === conv &&
			conversationsStore.activeMessages.length > 0
		) {
			reached = true;
			await conversationsStore.paging.loadThrough(msg);
		}

		const el = document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(msg)}"]`);

		if (el) {
			el.scrollIntoView({ behavior: 'instant', block: 'center' });

			const box = el.getBoundingClientRect();

			if (box.height > 0 && box.top < window.innerHeight && box.bottom > 0) {
				el.setAttribute('data-landed', '');
				setTimeout(() => el.removeAttribute('data-landed'), LANDED_MS);

				return true;
			}
		}

		await new Promise((resolve) => setTimeout(resolve, 100));
	}

	toast.info('That message is not in this chat any more (it may be on another branch).');

	return false;
}

/**
 * What the main process says when the person pinned words in the Browser: checked field by field here too, since it crosses a process boundary
 * (strings only; the address must be http(s); the store checks them once more). A bad message pins nothing and says so.
 */
export function pinWebPayload(words: object): Promise<boolean> {
	const record: Record<string, unknown> = { ...words };
	const { text, title, url } = record;

	if (typeof text !== 'string' || typeof url !== 'string') {
		toast.error('Those words could not be pinned.');

		return Promise.resolve(false);
	}

	return pinWebWords(text, url, typeof title === 'string' ? title : '');
}
