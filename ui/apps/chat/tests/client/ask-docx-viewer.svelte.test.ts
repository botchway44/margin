// The Word viewer in a real browser (docs/plans/select-and-ask.md 3.7, S5): a hostile file shows as plain words, with no script, no live link, no style from the
// file, no picture and no request; and the words a person selects come out as "paragraphs N-M under '<heading>'".
import '../../src/app.css';
import { docx, letter, link, p, rels } from './components/docx-fixture';
import AskDocxViewer from '#lib/components/app/ask/AskDocxViewer.svelte';
import { placeText } from '#lib/services/ask-parts.ts';
import { itemFromRange } from '#lib/utils/ask/place.ts';
import { askRangeFromSelection } from '#lib/utils/selection/text-range.ts';
import { zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const file = { modified: 1, name: 'plan.docx', path: 'work/plan.docx', size: 1000 };
const serve = (bytes: Uint8Array) =>
	vi.spyOn(globalThis, 'fetch').mockResolvedValue(
		new Response(bytes.slice().buffer, {
			headers: {
				'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
			}
		})
	);

async function until(check: () => boolean, ms = 10_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out: ' + document.body.innerHTML.slice(0, 600));

		await new Promise((r) => setTimeout(r, 20));
	}
}

const view = () => document.querySelector<HTMLElement>('[data-testid=askdocx-view]');
const failed = () => document.querySelector('[data-testid=askdocx-error]');

async function open(bytes: Uint8Array) {
	serve(bytes);
	render(AskDocxViewer, { file });
	await until(() => view() !== null || failed() !== null);
}

afterEach(() => {
	vi.restoreAllMocks();
	window.getSelection()?.removeAllRanges();
});

describe('a letter', () => {
	it('is drawn as a page: one selectable part, a numbered paragraph each, headings marked', async () => {
		await open(letter());

		const part = view()!;

		expect(part.getAttribute('data-ask-part')).toBe('work/plan.docx');
		expect(part.getAttribute('data-ask-from')).toBe('docx');
		expect(
			[...part.querySelectorAll('[data-para]')].map((e) => e.getAttribute('data-para'))
		).toEqual(['1', '2', '3', '4', '5', '6', '7']);
		expect(
			[...part.querySelectorAll('[data-ask-heading]')].map((e) => e.textContent?.trim())
		).toEqual(['Plan', 'Budget', 'Later']);
		// the part's text is the paragraphs, one per line: the offsets of a selection are in this text
		expect(part.textContent).toBe(
			'Plan\nThis is the introduction.\nBudget\nRent: 1,240.00\nUtilities: 310.50\nLater\nThe end.\n'
		);
	});

	it('gives the paragraphs and the heading for two paragraphs selected', async () => {
		await open(letter());

		const [rent, utilities] = [...view()!.querySelectorAll('[data-para="4"], [data-para="5"]')].map(
			(e) => e.firstChild!
		);
		const range = document.createRange();

		range.setStart(rent, 0);
		range.setEnd(utilities, utilities.textContent!.trimEnd().length);
		window.getSelection()!.removeAllRanges();
		window.getSelection()!.addRange(range);

		const found = askRangeFromSelection(window.getSelection());

		expect(found.ok).toBe(true);

		if (!found.ok) return;

		const item = itemFromRange(found.range, 'x');

		expect(item.quote).toBe('Rent: 1,240.00\nUtilities: 310.50');
		expect(item.source).toMatchObject({
			from: 'docx',
			title: 'plan.docx',
			where: 'work/plan.docx'
		});
		expect(placeText(item.at)).toBe('paragraphs 4-5 under "Budget"');
	});

	it('offers the whole file as one card', async () => {
		await open(letter());

		expect(document.querySelector('[data-testid=ask-file]')).not.toBeNull();
	});
});

describe('a hostile file', () => {
	const hostile = docx(
		p('<script>window.__pwned=1</script>') +
			p('<img src=x onerror="window.__pwned=2"> <b onclick="window.__pwned=3">bold</b>') +
			link('rId1', 'click here') +
			link('rId2', 'a script link') +
			'<w:p><w:r><w:drawing/></w:r></w:p>' +
			p('after', 'Heading1'),
		{
			extra: {
				'word/media/image1.png': new Uint8Array([1, 2, 3]),
				'word/vbaProject.bin': new Uint8Array([1, 2, 3])
			},
			rels: rels([
				{ external: true, id: 'rId1', target: 'https://evil.example/track?x=1', type: 'hyperlink' },
				{ external: true, id: 'rId2', target: 'javascript:window.__pwned=4', type: 'hyperlink' },
				{ external: true, id: 'rId3', target: 'https://evil.example/pixel.png', type: 'image' },
				{
					external: true,
					id: 'rId4',
					target: 'https://evil.example/template.dotm',
					type: 'attachedTemplate'
				}
			])
		}
	);

	it('shows its words as words: the script and the handlers are text, nothing is a live element', async () => {
		await open(hostile);

		const part = view()!;

		expect(part.textContent).toContain('<script>window.__pwned=1</script>');
		expect(part.textContent).toContain('onerror="window.__pwned=2"');
		expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();

		for (const tag of [
			'script',
			'img',
			'a',
			'iframe',
			'object',
			'embed',
			'form',
			'input',
			'svg',
			'video',
			'audio',
			'link',
			'style',
			'b'
		])
			expect(part.querySelector(tag), tag).toBeNull();

		for (const el of part.querySelectorAll('*'))
			for (const name of el.getAttributeNames())
				expect(/^(on|href$|src$|style$|srcdoc$|xlink)/i.test(name), `${el.tagName} ${name}`).toBe(
					false
				);
	});

	it('makes a link its words and its address as text, a script address as words only', async () => {
		await open(hostile);

		const text = view()!.textContent!;

		expect(text).toContain('click here [https://evil.example/track?x=1]');
		expect(text).toContain('a script link\n');
		expect(text).not.toContain('javascript:');
	});

	it('asks the network for nothing but the file: no picture, no template, no link is fetched', async () => {
		const fetched = serve(hostile);

		render(AskDocxViewer, { file });
		await until(() => view() !== null);

		expect(fetched).toHaveBeenCalledTimes(1);
		expect(decodeURIComponent(String(fetched.mock.calls[0][0]))).toContain('work/plan.docx');
		expect(
			document
				.querySelector('[data-testid=askdocx]')!
				.querySelectorAll('img, iframe, link, script, a, object, embed').length
		).toBe(0);
	});

	it('says how many pictures it did not draw, outside the selectable words', async () => {
		await open(hostile);

		const note = document.querySelector('[data-testid=askdocx-pictures]');

		expect(note?.textContent).toMatch(/1 picture/);
		expect(view()!.contains(note)).toBe(false);
	});
});

describe('a file that cannot be shown', () => {
	it('says so in plain words, with no page and no Ask button, for a zip bomb', async () => {
		await open(zipSync({ 'word/document.xml': new Uint8Array(60_000_000) }, { level: 9 }));

		expect(failed()?.textContent).toMatch(/too big|too large|too much/i);
		expect(view()).toBeNull();
		expect(document.querySelector('[data-testid=ask-file]')).toBeNull();
	});

	it('says it is not a Word file for bytes that are not one', async () => {
		await open(new TextEncoder().encode('hello'));

		expect(failed()?.textContent).toMatch(/not a Word/i);
	});

	it('does not even download a file the store lists as over the cap', async () => {
		const fetched = serve(letter());

		render(AskDocxViewer, { file: { ...file, size: 11 * 1024 * 1024 } });
		await until(() => failed() !== null);

		expect(fetched).not.toHaveBeenCalled();
	});
});

describe('a very long document', () => {
	it('draws the paragraphs up to the cap and says the rest is not shown', async () => {
		await open(docx(Array.from({ length: 5600 }, (_, i) => p(`paragraph ${i + 1}`)).join('')));

		expect(view()!.querySelectorAll('[data-para]').length).toBe(5000);
		expect(document.querySelector('[data-testid=askdocx-cut]')).not.toBeNull();
	}, 30_000);
});

describe('the paragraph cursor (review of #739)', () => {
	it('is announced: the page names the paragraph the cursor is on', async () => {
		await open(letter());

		const part = view()!;

		part.focus();
		part.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
		part.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
		await until(() => part.getAttribute('aria-activedescendant') !== null);

		const target = document.getElementById(part.getAttribute('aria-activedescendant')!);

		expect(target?.getAttribute('data-para')).toBe('2');
	});
});
