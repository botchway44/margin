// Interactive explanation blocks in rendered markdown: after the HTML is in the page, each finished explain-html
// block gets an ExplainFrame (the locked box). A block still streaming is not here yet, so a half-written page never runs.
import ExplainFrame from '../ExplainFrame.svelte';
import { EXPLAIN_BLOCK_CLASS, EXPLAIN_RENDERED_ATTR } from '#lib/explain/constants.ts';
import { mount } from 'svelte';

/** `message` is the whole message the blocks are in: its words (not its drawings) go to the model if a repair is needed. */
export function renderExplainBlocks(container: HTMLElement, message: string) {
	const nodes = container.querySelectorAll<HTMLElement>(`pre.${EXPLAIN_BLOCK_CLASS}:not([${EXPLAIN_RENDERED_ATTR}])`);

	for (const node of nodes) {
		node.setAttribute(EXPLAIN_RENDERED_ATTR, 'true');

		const source = node.textContent ?? '';

		node.textContent = '';
		mount(ExplainFrame, { props: { context: message, source }, target: node });
	}
}
