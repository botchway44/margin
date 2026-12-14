/**
 * Did a batch of DOM changes touch the WORDS the still shows (docs/plans/select-and-ask.md 3.9)? Only the parts (`[data-ask-part]`) count: a card removed from
 * the box below the words, or a number on a marker that is drawn over them (AskBubble renumbering), does not move a word, so it must not throw the still away.
 * A change counts when it happens inside a part, or adds or removes a part (or something holding one).
 */
const PART = '[data-ask-part]';

const elementOf = (node: Node | null): Element | null => (node === null ? null : node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement);

const holdsPart = (node: Node): boolean => node.nodeType === Node.ELEMENT_NODE && ((node as Element).matches(PART) || (node as Element).querySelector(PART) !== null);

export function touchesWords(records: readonly MutationRecord[]): boolean {
	return records.some((r) => {
		if (elementOf(r.target)?.closest(PART)) return true;

		return [...r.addedNodes, ...r.removedNodes].some(holdsPart);
	});
}
