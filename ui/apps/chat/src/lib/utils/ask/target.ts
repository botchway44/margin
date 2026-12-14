/**
 * Where an asked-about thing goes (docs/plans/select-and-ask.md 3.2): inside a chat, to that chat; anywhere else, to the new-chat composer and New chat
 * opens. The model is not called: the cards wait above the message box and the person presses Send. Pure, so it is tested alone.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { ROUTES } from '#lib/constants/routes.constants.ts';

export interface AskTarget {
	/** the key the cards are kept under: the chat's id, or the new-chat composer's */
	key: string;
	/** no chat is on screen: New chat is opened first */
	openNewChat: boolean;
}

/** The chat a page shows: only the chat route is a chat. A project, a schedule, a model or a connector page has an `id` too, and that is not a chat's. */
export function chatIdOnPage(routeId: string | null, id: string | undefined): string | undefined {
	return routeId === ROUTES.CHAT && id ? id : undefined;
}

export function askTarget(chatId: string | undefined, routeId?: string | null): AskTarget {
	// on the new-chat page already, opening it again would only add a history entry for every card
	return chatId ? { key: chatId, openNewChat: false } : { key: NEW_CHAT_DRAFT_KEY, openNewChat: routeId !== ROUTES.START };
}
