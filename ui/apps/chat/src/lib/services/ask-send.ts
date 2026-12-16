/**
 * Send, for selected things (docs/plans/select-and-ask.md 3.5): the things of the chat the message goes to become the extras the message keeps, once, and the
 * list is empty. A file that changed after it was selected is marked. Logs hold counts only.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { seenChatFile } from '#lib/services/chat-files.service.ts';
import { lastHome } from '#lib/services/home-cache.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import type { AskSource, DatabaseMessageExtraSelection } from '#lib/types/index.ts';
import { logEvent } from './runlog';

/** What a file is now, as `${modified}:${size}` (the same as when it was selected); undefined when the Files list does not have it. */
function currentVersion(source: AskSource): string | undefined {
	const row = seenChatFile(source.where) ?? lastHome()?.artifacts?.find((f) => f.path === source.where);

	return row ? `${row.modified}:${row.size}` : undefined;
}

/** Takes the selected things for the chat the message is going to (`chatId` undefined: the new chat's). */
export function takeAskExtras(chatId: string | undefined): DatabaseMessageExtraSelection[] {
	// the first message of a new chat: a picture opened in the panel from the draft goes with it to the chat it makes
	if (!chatId) sidePanel.draftSending();

	const extras = askStore.consumeAsExtras(chatId ?? NEW_CHAT_DRAFT_KEY, currentVersion);

	if (extras.length) logEvent('ask.send', chatId ?? null, { count: extras.length, pictures: extras.filter((e) => e.base64Url).length });

	return extras;
}
