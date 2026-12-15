// C-107: the export picker dialog on a phone: the buttons are tap-sized, the close X stays clear of the description, and the description is centred (C-307).
import '../../src/app.css';
import DialogConversationSelection from '#lib/components/app/dialogs/DialogConversationSelection.svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const chat = (id: string) => ({ id, lastModified: 1, name: `chat ${id}` }) as DatabaseConversation;

describe.each([
	[390, 844],
	[1440, 900]
])('export picker dialog at %i wide', (width, height) => {
	it('has 44px buttons on a phone and a description that stops short of the close X', async () => {
		await page.viewport(width, height);

		const screen = render(DialogConversationSelection, {
			conversations: ['a', 'b'].map(chat),
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined,
			open: true
		});

		await expect.element(screen.getByRole('button', { name: /^Export/ })).toBeVisible();

		// layout height: the open animation scales the box, so getBoundingClientRect would read 5% short
		const heightOf = (name: RegExp | string) => {
			const button = screen.getByRole('button', { name }).element();

			if (!(button instanceof HTMLElement)) throw new Error('not an HTML button');

			return button.offsetHeight;
		};

		if (width < 768) {
			expect(heightOf('Cancel')).toBeGreaterThanOrEqual(44);
			expect(heightOf(/^Export/)).toBeGreaterThanOrEqual(44);
		}

		const close = screen.getByRole('button', { name: 'Close' }).element().getBoundingClientRect();
		const description = document.querySelector('[data-slot="dialog-description"]');

		if (!description) throw new Error('no description');

		const range = document.createRange();

		range.selectNodeContents(description);

		if (width < 768) {
			// centred on a phone: the widest line sits in the middle of the screen, not pushed left by padding meant for the X
			const widest = [...range.getClientRects()].sort((a, b) => b.width - a.width)[0];

			expect(Math.abs((widest.left + widest.right) / 2 - width / 2)).toBeLessThan(8);
		}

		for (const line of range.getClientRects()) {
			const overlaps =
				line.right > close.left &&
				line.left < close.right &&
				line.bottom > close.top &&
				line.top < close.bottom;

			expect(overlaps).toBe(false);
		}
	});
});
