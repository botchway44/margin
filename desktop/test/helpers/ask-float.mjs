// Shared by the ask specs (S9a, docs/plans/floating-ask-input.md): the small comment popover next to the selection.
//   import { waitCardsFor, commentFloat } from './helpers/ask-float.mjs';
// A selection, an area or a drawing is offered in the popover first; the card exists only after Enter (or the check). `waitCardsFor` is the old "wait until N cards"
// that ALSO adds a pending one: whenever the popover is open and the count is not yet N, it presses the check (an empty comment is a real way to add).
export const waitCardsFor = (page, timeout = 10000) => async (n) => {
	const deadline = Date.now() + timeout;

	for (;;) {
		const have = await page.getByTestId('ask-card').count();

		if (have === n) return;

		if (await page.getByTestId('ask-float-add').count()) {
			await page.getByTestId('ask-float-add').click();
			await page.getByTestId('ask-float').waitFor({ state: 'detached', timeout: 5000 });
			continue;
		}

		if (Date.now() > deadline) throw new Error(`waitCards(${n}): ${have} cards, and no comment popover open`);
		await page.waitForTimeout(100);
	}
};

/** Types a comment in the popover (if there is one to type) and presses Enter: the card is added with it. */
export async function commentFloat(page, text = '') {
	await page.getByTestId('ask-float-input').waitFor({ timeout: 8000 });
	if (text) await page.keyboard.type(text);
	await page.keyboard.press('Enter');
	await page.getByTestId('ask-float').waitFor({ state: 'detached', timeout: 5000 });
}

/** The white pill against the selected words (S9a): it must not cover them, must hang within 24 px of where they end, and must be 36 px tall (44 under 1024). */
export async function pillBesideWords(page, width) {
	await page.waitForTimeout(250); // its 120 ms fade-in is done: measure it at rest

	const m = await page.evaluate(() => {
		const rs = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 0 && r.height > 0);
		const last = rs[rs.length - 1];
		const pill = document.querySelector('[data-testid=selection-bar]').getBoundingClientRect();
		const covers = rs.some((r) => pill.left < r.right && pill.right > r.left && pill.top < r.bottom - 1 && pill.bottom > r.top + 1);
		const gap = pill.top >= last.bottom - 1 ? pill.top - last.bottom : Math.min(...rs.map((r) => r.top)) - pill.bottom;

		return { covers, gap, near: pill.left <= last.right + 24 && pill.right >= last.right - 24, h: pill.height };
	});

	return { ...m, ok: !m.covers && m.gap <= 24 && m.near && m.h >= (width < 1024 ? 43.5 : 35.5) };
}
