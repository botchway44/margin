// Show in Finder buttons (RevealButton.svelte in the Files rows and path bar): each one is named for its own row ("Show report.md in Finder"), the model-made name is shown the way the row
// shows it (invisible and direction characters written out) and cut short, and a row reserves room on its right only when the button is drawn (never in a plain browser).
import '../../src/app.css';
import FilesDirRow from '#lib/components/app/side-panel/FilesDirRow.svelte';
import FilesPathBar from '#lib/components/app/side-panel/FilesPathBar.svelte';
import FilesRow from '#lib/components/app/side-panel/FilesRow.svelte';
import { crumbs, revealLabel } from '#lib/utils/files-path.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

const RLO = String.fromCodePoint(0x202e);
const CHAT = 'aaaaaaaa-1111-4111-8111-111111111111';
const FILE = { kind: 'document' as const, modified: Date.now() / 1000, name: 'report.md', path: `@chat/${CHAT}/work/report.md`, preview: '', rel: 'work/report.md', size: 1, type: 'document' };

function withDesktop(on: boolean): void {
	Object.defineProperty(window, 'desktop', { configurable: true, value: on ? { files: { reveal: async () => ({ ok: true }) } } : undefined });
}

afterEach(() => {
	cleanup();
	withDesktop(false);
});

describe('Show in Finder names', () => {
	it('a file row says which file', async () => {
		withDesktop(true);
		render(FilesRow, { file: FILE });
		await expect.element(page.getByRole('button', { name: 'Show report.md in Finder' })).toBeVisible();
		expect(document.querySelector('[data-testid="reveal-button"]')?.getAttribute('title')).toBe('Show report.md in Finder');
	});

	it('a folder row says which folder, and the path bar names the folder on screen', async () => {
		withDesktop(true);
		render(FilesDirRow, { name: 'docs', onopen: () => {}, open: `@chat/${CHAT}/work/docs`, rel: 'work/docs' });
		await expect.element(page.getByRole('button', { name: 'Show folder docs in Finder' })).toBeVisible();
		cleanup();
		render(FilesPathBar, { canUp: true, ongo: () => {}, onup: () => {}, open: `@chat/${CHAT}/work/docs`, openLabel: revealLabel('docs', 'folder'), pieces: crumbs('work/docs') });
		await expect.element(page.getByRole('button', { name: 'Show folder docs in Finder' })).toBeVisible();
	});

	it("the path bar at the chat's top folder says so", async () => {
		withDesktop(true);
		render(FilesPathBar, { canUp: false, ongo: () => {}, onup: () => {}, open: `@chat/${CHAT}/work`, openLabel: "Show this chat's folder in Finder", pieces: crumbs('work') });
		await expect.element(page.getByRole('button', { name: "Show this chat's folder in Finder" })).toBeVisible();
	});

	it('a hostile name is written out and cut short in the label', async () => {
		withDesktop(true);
		const name = `a${RLO}b${'x'.repeat(200)}.md`;

		render(FilesRow, { file: { ...FILE, name } });
		const label = document.querySelector('[data-testid="reveal-button"]')?.getAttribute('aria-label') ?? '';

		expect(label).toContain('<U+202E>');
		expect(label).not.toContain(RLO);
		expect(label.length).toBeLessThan(100);
	});

	it('a label is cut by whole characters: an emoji pair or a <U+...> escape is never split', () => {
		const emoji = revealLabel(`${'x'.repeat(58)}\u{1F600}\u{1F600}.md`, 'file');
		const escape = revealLabel(`${'x'.repeat(55)}${RLO}${RLO}.md`, 'file');

		expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
		expect(escape).not.toMatch(/<U\+[0-9A-F]{0,3}…/);
		expect(escape).not.toMatch(/<[^>]*…/);
	});

	it('the room on the right is kept only when the button is drawn', () => {
		withDesktop(false);
		render(FilesRow, { file: FILE });
		render(FilesDirRow, { name: 'docs', onopen: () => {}, open: `@chat/${CHAT}/work/docs`, rel: 'work/docs' });
		expect(document.querySelector('[data-testid="reveal-button"]')).toBeNull();
		for (const id of ['side-file', 'side-dir']) expect(document.querySelector(`[data-testid="${id}"]`)?.className, id).not.toContain('pr-12');
		cleanup();
		withDesktop(true);
		render(FilesRow, { file: FILE });
		expect(document.querySelector('[data-testid="side-file"]')?.className).toContain('pr-12');
	});
});
