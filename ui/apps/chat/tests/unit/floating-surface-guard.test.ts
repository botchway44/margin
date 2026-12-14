import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A floating surface is never see-through (AGENTS.md section 4, "Floating surfaces are solid"). A dialog, popover, menu, card, toast,
 * sticky bar or sticky header sits over text; a translucent fill (`bg-muted/60`, a `color-mix(... transparent)` token, `backdrop-blur`
 * instead of a fill) lets that text bleed through and the person cannot read either one (2026-12-09: "these windows shouldn't be
 * transparent else I can't read"). This fails when one comes back, in light and dark (both read the same tokens).
 *
 * Not floating surfaces, so allowed: scrims (the dimmed layer behind a dialog, which is meant to show the page), hover and focus
 * tints on a row, and small chips over a picture.
 */
const CHAT_SRC = join(import.meta.dirname, '../../src');
const LIB_SRC = join(import.meta.dirname, '../../../../lib/ui/src');
const STYLES = join(LIB_SRC, 'lib/styles');

function files(dir: string, ext: RegExp): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return files(path, ext);

		return ext.test(path) ? [path] : [];
	});
}

/** files whose blur is a scrim (the dimmed layer behind a dialog or a drop), with the reason */
const SCRIMS: Record<string, string> = {
	'alert-dialog-overlay.svelte': 'scrim behind a dialog',
	'ChatScreenDragOverlay.svelte': 'full-window drop scrim, the page is meant to show through',
	'dialog-overlay.svelte': 'scrim behind a dialog',
	'drawer-overlay.svelte': 'scrim behind a drawer',
	'DropImportOverlay.svelte': 'full-window drop scrim, the page is meant to show through'
};
/** a small label or button over a picture, not a surface that holds text from the page; keep this list short */
// AskStage: the light tint over an area the person picked on a picture (the picture must show through it; it holds no text)
const OVER_PICTURES = ['ChatAttachmentsListItemThumbnailImage.svelte', 'AskStage.svelte'];
/** a form control's own fill (a radio dot), not a surface */
const CONTROLS = ['radio-group-item.svelte'];
const FLOATING_LINE = /\b(sticky|fixed|absolute)\b|\bz-(10|20|30|40|50)\b|matte-float|stickyClass|\bbg-popover\b/;
const STATE_VARIANT = /^(hover|focus|focus-visible|focus-within|active|disabled|group-hover|peer-.*|data-.*|aria-.*|selection|placeholder|file)$/;

/** every class token on the line that is a translucent background and not a state tint */
function translucentBackgrounds(line: string): string[] {
	return line.split(/[\s"'`{}]+/).filter((token) => {
		const parts = token.split(':');
		const last = parts[parts.length - 1] ?? '';

		if (parts.slice(0, -1).some((variant) => STATE_VARIANT.test(variant))) return false;

		return /^bg-.+\/\d+$/.test(last) || /^bg-\(--.+\)\/\d+$/.test(last);
	});
}

describe('floating surfaces are solid', () => {
	const sources = [...files(CHAT_SRC, /\.svelte$/), ...files(LIB_SRC, /\.(svelte|ts)$/)];

	it('finds the sources (so a green run means something)', () => {
		expect(sources.length).toBeGreaterThan(200);
	});

	it('the panel tokens are solid colours, not a mix with transparent', () => {
		const css = files(STYLES, /\.css$/).map((path) => readFileSync(path, 'utf8')).join('\n');
		const tokens = css.split('\n').filter((line) => /--float-panel-background/.test(line) && /^\s*--float/.test(line));

		expect(tokens.length).toBeGreaterThanOrEqual(2);
		for (const line of tokens) expect(line, line).not.toMatch(/transparent|color-mix|rgba|\/\s*0?\./);
	});

	it('the shared floating panel (matte-float) has no backdrop blur', () => {
		const surfaces = readFileSync(join(STYLES, 'surfaces.css'), 'utf8');
		const start = surfaces.indexOf('@utility matte-float {');
		const block = surfaces.slice(start, surfaces.indexOf('}', start));

		expect(start).toBeGreaterThan(-1);
		expect(block).not.toMatch(/backdrop-filter/);
	});

	it('no floating element has a translucent background or a blur', () => {
		const offenders: string[] = [];

		for (const file of sources) {
			const name = file.split('/').pop() ?? '';

			if (name in SCRIMS || OVER_PICTURES.includes(name) || CONTROLS.includes(name)) continue;

			readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
				const where = `${file.replace(join(import.meta.dirname, '../../../../'), '')}:${index + 1}`;
				const blurred = /\bbackdrop-blur-(xs|sm|md|lg|xl|2xl|3xl|\[)/.test(line);

				// glass: a translucent fill and a blur on one element, wherever it sits, is a see-through surface
				if (blurred && !FLOATING_LINE.test(line)) {
					for (const token of translucentBackgrounds(line).filter((bg) => /^(.+:)?bg-(background|muted|popover|card|black|white)\//.test(bg))) offenders.push(`${where} ${token} with blur`);

					return;
				}

				if (!FLOATING_LINE.test(line)) return;

				if (/\bbackdrop-blur(?!-none)/.test(line)) offenders.push(`${where} blur`);

				for (const token of translucentBackgrounds(line)) offenders.push(`${where} ${token}`);
			});
		}

		expect(offenders).toEqual([]);
	});

	it('the scrims over live content have no backdrop blur (a blurred layer over a repainting chart flickers the window)', () => {
		const offenders: string[] = [];

		for (const name of ['dialog', 'alert-dialog', 'drawer']) {
			const source = readFileSync(join(LIB_SRC, `lib/components/ui/${name}/${name}-overlay.svelte`), 'utf8');

			if (/backdrop-blur|backdrop-filter/.test(source)) offenders.push(`${name}-overlay.svelte`);
		}

		expect(offenders).toEqual([]);
	});

	it('the sidebar is solid and has no backdrop filter (it flickered over a scrolling page)', () => {
		const surfaces = readFileSync(join(STYLES, 'surfaces.css'), 'utf8');
		const start = surfaces.indexOf('@utility sidebar-surface {');
		const block = surfaces.slice(start, surfaces.indexOf('}', start));
		const tokens = readFileSync(join(STYLES, 'tokens/components.css'), 'utf8').split('\n').filter((line) => /^\s*--sidebar-background:/.test(line));

		expect(start).toBeGreaterThan(-1);
		expect(block).toMatch(/backdrop-filter:\s*none/);
		expect(tokens).toHaveLength(1);
		expect(tokens[0]).not.toMatch(/transparent|rgba|\/\s*0?\./);

		const aside = readFileSync(join(CHAT_SRC, 'lib/components/app/navigation/SidebarNavigation/SidebarNavigation.svelte'), 'utf8');

		expect(aside).not.toMatch(/transition-\[[^\]]*backdrop-filter/);
	});

	it('the composer and card surfaces fill with the solid glass token, not the translucent one', () => {
		const surfaces = readFileSync(join(STYLES, 'surfaces.css'), 'utf8');

		for (const name of ['chat-form-surface', 'card-surface']) {
			const start = surfaces.indexOf(`@utility ${name} {`);
			const block = surfaces.slice(start, surfaces.indexOf('}', start));

			expect(start, name).toBeGreaterThan(-1);
			expect(block, name).toMatch(/--glass-background: var\(--surface-glass-solid\)/);
		}
	});

	it('the task card is a solid surface', () => {
		const card = readFileSync(join(CHAT_SRC, 'lib/components/app/tasks/TaskRunCard.svelte'), 'utf8');

		expect(card).toMatch(/data-testid="task-card"/);
		expect(card).toMatch(/matte-float|bg-popover/);
		expect(translucentBackgrounds(card)).toEqual([]);
	});
});
