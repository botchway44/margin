// Home's For you band ends in a wavy edge. It once took the page's muted grey at 30%, which on the light page is
// nearly the page's own colour: the band and its wave vanished in light mode. This holds, on what the browser renders,
// that the wave is there in BOTH themes, is the band's own colour, and is a visible step off the page.
import '../../src/app.css';
import HomeBand from '#lib/components/app/home/HomeBand.svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

// the colour as the browser resolves it, as r, g, b in 0..1, laid over the page colour (the band and its wave may be translucent)
function rgb(css: string, over: string): number[] {
	const probe = document.createElement('canvas').getContext('2d');

	if (!probe) throw new Error('no canvas');

	probe.fillStyle = over;
	probe.fillRect(0, 0, 1, 1);
	probe.fillStyle = css;
	probe.fillRect(0, 0, 1, 1);

	return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n / 255);
}

const gap = (a: string, b: string, over: string) =>
	Math.max(...rgb(a, over).map((n, i) => Math.abs(n - rgb(b, over)[i])));

afterEach(() => document.documentElement.classList.remove('dark'));

describe('HomeBand wave', () => {
	for (const theme of ['light', 'dark'] as const) {
		it(`shows the wave in ${theme} mode, in the band's colour and a step off the page`, async () => {
			await page.viewport(1440, 900);
			document.documentElement.classList.toggle('dark', theme === 'dark');

			const screen = render(HomeBand, {
				children: createRawSnippet(() => ({ render: () => '<p>x</p>' }))
			});
			const band = screen.container.querySelector<HTMLElement>('[data-testid="home-band"] > div');
			const wave = screen.container.querySelector<SVGPathElement>('[data-testid="home-wave"] path');
			const svg = screen.container.querySelector<SVGElement>('[data-testid="home-wave"]');

			if (!band || !wave || !svg) throw new Error('the band or its wave is not rendered');

			expect(svg.getBoundingClientRect().height).toBeGreaterThan(8);

			// the page colour as the browser resolves it: a probe painted with the token
			const probe = document.createElement('div');

			probe.style.backgroundColor = 'var(--surface-page)';
			document.body.append(probe);

			const page_ = getComputedStyle(probe).backgroundColor;

			probe.remove();

			const bandFill = getComputedStyle(band).backgroundColor;
			const waveFill = getComputedStyle(wave).fill;

			expect(gap(waveFill, bandFill, page_)).toBeLessThan(0.01);
			expect(gap(waveFill, page_, page_)).toBeGreaterThan(0.02);
		});
	}
});
