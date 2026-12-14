/**
 * Where an asked-about thing goes (docs/plans/select-and-ask.md 3.2): inside a chat, to that chat; anywhere else, to the new-chat composer and New chat
 * opens. The model is not called: the cards wait above the message box and the person presses Send. Pure, so it is tested alone.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';

export interface AskTarget {
	/** the key the cards are kept under: the chat's id, or the new-chat composer's */
	key: string;
	/** no chat is on screen: New chat is opened first */
	openNewChat: boolean;
}

export function askTarget(chatId: string | undefined): AskTarget {
	return chatId ? { key: chatId, openNewChat: false } : { key: NEW_CHAT_DRAFT_KEY, openNewChat: true };
}
