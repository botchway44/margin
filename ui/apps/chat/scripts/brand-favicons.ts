import { FAVICON_PATHS } from '../src/lib/constants/pwa.constants';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT_DIR = resolve(HERE, '..', 'static');

/** Margin's own icon (original artwork), keyed by the favicon file it becomes. The light page gets the dark tile. */
export const BRAND_FAVICONS = {
	[FAVICON_PATHS.SVG_DARK]: 'margin-icon-dark.svg',
	[FAVICON_PATHS.SVG_LIGHT]: 'margin-icon.svg'
} as const;

/**
 * Copy Margin's light and dark icon sources into the favicon files in the static
 * directory, where they are served as they are and feed the PWA asset generator.
 */
export function writeBrandFavicons(outDir: string = DEFAULT_OUT_DIR): void {
	mkdirSync(outDir, { recursive: true });

	for (const [fileName, source] of Object.entries(BRAND_FAVICONS)) {
		const from = resolve(HERE, '..', 'static', source);
		const to = resolve(outDir, fileName);

		copyFileSync(from, to);
		chmodSync(to, 0o644);
	}
}
