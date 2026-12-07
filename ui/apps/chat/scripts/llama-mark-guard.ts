import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Keeps the Llama brand marks (@ggml-org/llama-brand, CC BY-NC 4.0) out of what Margin ships.
 * They must not be Margin's identity or imply affiliation (see THIRD_PARTY_NOTICES.md).
 */

export interface LlamaFingerprints {
	/** sha256 of every file the brand package ships */
	hashes: Map<string, string>;
	/** the path data of its SVG marks, which survives being inlined into a script bundle */
	pathData: string[];
}

/** Words that may not name the app in its own page or manifest. */
const BANNED_NAMES = [/Llama Chat/i, /Llama Harness/i];
const MIN_PATH_LENGTH = 30;
const SKIP_DIRS = new Set(['node_modules', '.git']);

function walk(dir: string, out: string[]): void {
	if (!existsSync(dir)) return;

	for (const name of readdirSync(dir)) {
		if (SKIP_DIRS.has(name)) continue;

		const full = join(dir, name);

		if (statSync(full).isDirectory()) walk(full, out);
		else out.push(full);
	}
}

const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

export function loadLlamaFingerprints(brandDir: string): LlamaFingerprints {
	const files: string[] = [];

	walk(brandDir, files);
	const hashes = new Map<string, string>();
	const pathData = new Set<string>();

	for (const file of files) {
		const data = readFileSync(file);

		if (/\.(svg|png|icns|ico|webp)$/i.test(file)) hashes.set(sha(data), file);

		if (file.endsWith('.svg')) {
			for (const match of data.toString('utf-8').matchAll(/\sd="([^"]+)"/g)) {
				const d = match[1].trim();

				if (d.length >= MIN_PATH_LENGTH) pathData.add(d);
			}
		}
	}

	if (hashes.size === 0 || pathData.size === 0) {
		throw new Error(`no Llama brand files found in ${brandDir}: the guard has nothing to look for`);
	}

	return { hashes, pathData: [...pathData] };
}

/** The files under these folders that are a Llama mark or carry its path data. */
export function findLlamaMarks(dirs: string[], fingerprints: LlamaFingerprints): string[] {
	const files: string[] = [];

	for (const dir of dirs) walk(dir, files);
	const found: string[] = [];

	for (const file of files) {
		const data = readFileSync(file);

		if (fingerprints.hashes.has(sha(data))) {
			found.push(`${file} (a copy of ${fingerprints.hashes.get(sha(data))})`);

			continue;
		}

		if (data.length > 5_000_000 || !/\.(svg|js|mjs|css|html|json|webmanifest)$/i.test(file)) continue;

		const text = data.toString('utf-8');

		if (fingerprints.pathData.some((d) => text.includes(d))) found.push(`${file} (Llama path data)`);
	}

	return found;
}

/** The files that name the app with a Llama name. */
export function findBannedNames(files: string[]): string[] {
	return files.filter((file) => {
		const text = readFileSync(file, 'utf-8');

		return BANNED_NAMES.some((re) => re.test(text));
	});
}
