/**
 * The new-chat page's first message makes a chat: what was open in the panel there (its record, and a picture or PDF from an attachment) goes to THAT chat, by its id, and to no other
 * (stores/side-panel.svelte.ts calls this; split out so the handover has one home and one test).
 */
import type { ChatPanel } from './panel-by-chat.ts';
import { remember } from './panel-by-chat.ts';
import type { PanelDoc } from './panel-doc.ts';
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';

/** Tells the desktop app's browser about a chat (it owns the chat's tabs). Nothing happens outside the desktop app, or where there is no window at all (a test). */
export function tellBrowser(action: 'adoptDraft' | 'forgetChat', chat: string) {
	if (typeof window === 'undefined') return;

	void window.desktop?.browser?.run(action, { chat })?.catch(() => undefined);
}

/** The draft's record and picture are taken out of the maps and, when the page already moved on, put under the new chat's id.. `onDraft`: the chat on screen is still the draft (the caller renames it and saves it itself). */
export function adoptDraft(panels: Map<string, ChatPanel>, docs: Map<string, PanelDoc>, id: string, onDraft: boolean): void {
	const draft = panels.get(NEW_CHAT_DRAFT_KEY);
	const picture = docs.get(NEW_CHAT_DRAFT_KEY);

	panels.delete(NEW_CHAT_DRAFT_KEY);
	docs.delete(NEW_CHAT_DRAFT_KEY);

	// the page already moved on before the chat was made: its record is moved all the same
	if (onDraft) return;

	if (draft) remember(panels, id, draft);

	if (picture) docs.set(id, { ...picture, chat: id });
}
