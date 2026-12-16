/**
 * The boards that are open on screen, by chat, and the chats that have a board at all. The model's board tools change an open board through it (so its drawing and its undo
 * stay the truth and its own autosave saves the result); a chat whose board is not open is read and written through the store instead (services/board-tools.service.ts).
 */
export interface LiveBoard {
	/** every element, deleted ones too, as JSON text */
	elementsText: () => string;
	/** replace the scene with these elements (JSON text); one undo step (only on the open board: the saved-file path has none) */
	replaceElements: (text: string) => void;
	/** true while the person is typing a text on the board (the words are not in the scene yet) */
	isEditing?: () => boolean;
}

const open = new Map<string, LiveBoard>();
const withBoard = new Set<string>();

/** The board of `chat` opened (a board) or closed (null). An open board is a chat that has one. */
export const setLiveBoard = (chat: string, board: LiveBoard | null): void => {
	if (board) {
		open.set(chat, board);
		withBoard.add(chat);
	} else open.delete(chat);
};

export const liveBoard = (chat: string): LiveBoard | undefined => open.get(chat);

/** The chat has a board: it is open now, or the store has its file. Only then are the board's tools offered to the model. */
export const hasBoard = (chat: string): boolean => withBoard.has(chat);

export const markBoard = (chat: string): void => {
	withBoard.add(chat);
};
