/**
 * The DOM range for character offsets in an element's text (the offsets `askRangeFromSelection` gave when the words were selected: characters of the part's
 * own text, in order). Used to put a selected thing's marker back after the page was drawn again (a zoom, a resize, coming back to a page). Null when the
 * text is shorter than the offsets, so a marker whose words moved away is hidden and never put somewhere wrong.
 */
export function rangeAtOffsets(root: Node, start: number, end: number, doc: Document = document): Range | null {
	if (!(start >= 0) || !(end > start)) return null;

	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const range = doc.createRange();

	let at = 0;
	let started = false;

	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const size = node.textContent?.length ?? 0;

		if (!started && start < at + size) {
			range.setStart(node, start - at);
			started = true;
		}

		if (started && end <= at + size) {
			range.setEnd(node, end - at);

			return range;
		}

		at += size;
	}

	return null;
}
