// Fails the build when any built file still names esm.sh: the whiteboard's font fallback is rewritten at build time (scripts/vite-plugin-board-font-fallback.ts).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const out = process.env.LLAMA_UI_OUT_DIR ?? './dist';
const hits = [];
const walk = (dir) => {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);

		if (statSync(p).isDirectory()) walk(p);
		else if (/\.(js|mjs|css|html)$/.test(name) && readFileSync(p, 'utf8').includes('esm.sh')) hits.push(p);
	}
};

if (!existsSync(out)) {
	console.error(`board chunks check: ${out} does not exist`);
	process.exit(1);
}
walk(out);
if (hits.length) {
	console.error(`board chunks check: these built files name esm.sh (the font fallback rewrite did not apply):\n${hits.join('\n')}`);
	process.exit(1);
}
console.log('board chunks check: no built file names esm.sh');
