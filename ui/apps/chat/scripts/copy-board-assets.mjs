// Copies the whiteboard's fonts out of @excalidraw/excalidraw into static/board-assets/fonts, so the board never asks a CDN for them
// (docs/plans/chat-whiteboard.md section 2). Excalidraw reads its fonts from window.EXCALIDRAW_ASSET_PATH; the page points that at ./board-assets/.
// Xiaolai (a 12 MB Chinese font) is left out: Chinese text on the board falls back to the system font. static/board-assets is generated, not committed.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const from = join(app, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts');
const to = join(app, 'static/board-assets/fonts');
const LEFT_OUT = new Set(['Xiaolai']);

if (!existsSync(from)) {
	console.log('board assets: @excalidraw/excalidraw is not installed, nothing copied');
	process.exit(0);
}

rmSync(to, { force: true, recursive: true });
mkdirSync(to, { recursive: true });

for (const family of readdirSync(from)) {
	if (!LEFT_OUT.has(family)) cpSync(join(from, family), join(to, family), { recursive: true });
}

console.log(
	`board assets: fonts copied to static/board-assets/fonts (${readdirSync(to).length} families)`
);
