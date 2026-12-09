/**
 * Where Send goes (docs/plans/annotate.md 4.1, owner answer 1): inside a chat it ADDS to that chat's box; from anywhere else it starts a
 * new chat. Either way the model is not called: the box is the last step, the person edits and presses Send. Pure, so it is tested alone.
 */
export type SendPlan = { target: 'chat'; chatId: string } | { target: 'new' };

export function planSend(chatId: string | undefined): SendPlan {
	return chatId ? { chatId, target: 'chat' } : { target: 'new' };
}

/** What is already in the box stays; the marks go under it. */
export function mergeMessage(existing: string, composed: string): string {
	return existing.trim() ? `${existing.trimEnd()}\n\n${composed}` : composed;
}
