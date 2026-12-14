// Select and ask, S6 follow-up (C-365): the still is dropped when the WORDS change, not when a card below them or a marker over them does.
import { touchesWords } from '#lib/utils/ask/words-changed.ts';
import { describe, expect, it } from 'vitest';

async function records(root: HTMLElement, change: () => void): Promise<MutationRecord[]> {
	const seen: MutationRecord[] = [];
	const watch = new MutationObserver((r) => seen.push(...r));

	watch.observe(root, { characterData: true, childList: true, subtree: true });
	change();
	await new Promise((r) => setTimeout(r, 0));
	seen.push(...watch.takeRecords());
	watch.disconnect();

	return seen;
}

describe('touchesWords', () => {
	const make = () => {
		const root = document.createElement('div');

		root.innerHTML = '<pre data-ask-part="a.txt">some words</pre><span data-testid="bubble">1</span>';
		document.body.append(root);

		return root;
	};

	it('a marker renumbered over the words (outside any part) does not count', async () => {
		const root = make();
		const bubble = root.querySelector('span') as HTMLElement;

		expect(touchesWords(await records(root, () => (bubble.firstChild as Text).data = '2'))).toBe(false);
		expect(touchesWords(await records(root, () => bubble.remove()))).toBe(false);
		root.remove();
	});

	it('a change to the words inside a part counts, so does a part being added or replaced', async () => {
		const root = make();
		const pre = root.querySelector('pre') as HTMLElement;

		expect(touchesWords(await records(root, () => ((pre.firstChild as Text).data = 'other words')))).toBe(true);
		expect(touchesWords(await records(root, () => pre.append(document.createElement('b'))))).toBe(true);

		const replacement = document.createElement('pre');

		replacement.setAttribute('data-ask-part', 'b.txt');
		expect(touchesWords(await records(root, () => pre.replaceWith(replacement)))).toBe(true);
		root.remove();
	});
});
