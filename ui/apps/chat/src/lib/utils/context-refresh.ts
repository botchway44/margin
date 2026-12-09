/** When the Context tab counts again, decided apart from the store so it can be tested. */
export function planRefresh(input: { busy: boolean; convId: string | null; shownFor: string | null }): { clear: boolean; run: boolean } {
	// another chat (or none) than the one the rows belong to: clear them FIRST, even if a reply is streaming, so one chat's rows never show under another's
	const clear = input.convId === null || input.shownFor !== input.convId;

	return { clear, run: input.convId !== null && !input.busy };
}
