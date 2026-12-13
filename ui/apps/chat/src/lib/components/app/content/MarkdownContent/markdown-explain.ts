// Interactive explanation blocks in rendered markdown: after the HTML is in the page, each finished explain-html
// block gets an ExplainFrame (the locked box). A block still streaming is not here yet, so a half-written page never runs.
import ExplainFrame from '../ExplainFrame.svelte';
import { EXPLAIN_BLOCK_CLASS, EXPLAIN_RENDERED_ATTR } from '#lib/explain/constants.ts';
import { mount } from 'svelte';

/** Most drawings one message may show; the rest are shown as code. */
export const MAX_DRAWINGS = 5;

/** `live`: the message was streaming in this very view, so a broken drawing is repaired at once; an older message shows its fallback with a Try again button instead. `message` is the whole message the blocks are in: its words (not its drawings) go to the model if a repair is needed. */
export function renderExplainBlocks(container: HTMLElement, message: string, live: boolean) {
	const nodes = container.querySelectorAll<HTMLElement>(`pre.${EXPLAIN_BLOCK_CLASS}:not([${EXPLAIN_RENDERED_ATTR}])`);
	const all = [...container.querySelectorAll<HTMLElement>(`pre.${EXPLAIN_BLOCK_CLASS}`)];

	for (const node of nodes) {
		node.setAttribute(EXPLAIN_RENDERED_ATTR, 'true');

		const source = node.textContent ?? '';

		if (all.indexOf(node) >= MAX_DRAWINGS) {
			// over the limit: the page is not run, only shown as text
			const note = document.createElement('p');
			const code = document.createElement('pre');

			note.textContent = `Only the first ${MAX_DRAWINGS} drawings in a message are drawn. This one is shown as code.`;
			note.setAttribute('data-testid', 'explain-over-limit');
			code.textContent = source;
			node.replaceChildren(note, code);

			continue;
		}

		node.textContent = '';
		mount(ExplainFrame, { props: { context: message, live, source }, target: node });
	}
}
