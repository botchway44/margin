import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The page builds no path inside the store's data folder (docs/plans/workspaces.md D22, slice W2).
 *
 * Where a chat's folder, its workspace's notes, `me/` and the rest sit is the store's to say (`ChatDirs`, one module); the page asks
 * (`GET /api/memory?conv=` returns the allowed list and the folder's other names). A second copy of that layout in the page was the bug: it
 * went stale the day chat folders moved into workspaces. This test reads every source file and fails on a line that makes such a path:
 * a template that puts a folder name after an interpolated base, or a data-folder name written as a string.
 */
const SRC = join(import.meta.dirname, '../../src');
const FOLDERS = 'chats|workspaces|notebooks|episodes|memory|me|schedule|trash|index|cache|migrations|logs|outputs|claude-run|sandbox';
const BUILT = new RegExp(String.raw`\}/(?:${FOLDERS})(?:/|\x60|'|")`); // `${root}/chats/...`, `${dir}/me`
const CONCAT = new RegExp(String.raw`['"\x60]/(?:${FOLDERS})/['"\x60]|\+\s*['"]/(?:${FOLDERS})(?:/|['"])`); // dir + '/chats/' + id
const JOINED = new RegExp(String.raw`\b(?:join|resolve)\([^)]*,\s*['"\x60](?:${FOLDERS})['"\x60]`); // join(root, 'chats', id)
const LISTED = new RegExp(String.raw`\[[^\]]*['"\x60](?:chats|workspaces|notebooks|episodes|migrations)['"\x60][^\]]*\]\s*\.join\(`); // [root, 'workspaces', ws].join('/')
const HELD = new RegExp(String.raw`(?:const|let|var)\s+\w+\s*(?::\s*\w+\s*)?=\s*['"\x60](?:chats|workspaces|notebooks|episodes|migrations|claude-run)['"\x60]`); // const sub = 'chats'
const NAMED = /['"\x60]\.(?:margin|llama-ui-lab)['"\x60]|\.(?:margin|llama-ui-lab)\//; // '.margin', '~/.margin/x'

/** The lines of a source text that build or name a data-folder path (comment-only lines are not code). */
export function dataFolderPaths(text: string): string[] {
	return text
		.split('\n')
		.filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
		.filter((line) => BUILT.test(line) || CONCAT.test(line) || NAMED.test(line) || JOINED.test(line) || LISTED.test(line) || HELD.test(line))
		.map((line) => line.trim());
}

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return sources(path);

		return /\.(?:ts|svelte)$/.test(path) && !/\.d\.ts$/.test(path) ? [path] : [];
	});
}

describe('the page builds no path inside the store data folder', () => {
	it('sees the sources, so a green run means something', () => {
		expect(sources(SRC).length).toBeGreaterThan(300);
	});

	it('finds nothing in any source file', () => {
		const found = sources(SRC).flatMap((file) => dataFolderPaths(readFileSync(file, 'utf8')).map((line) => `${file.slice(SRC.length)}: ${line}`));

		expect(found).toEqual([]);
	});

	it('does see the shapes it is meant to catch (a planted path fails it)', () => {
		const planted = [
			'`${root}/chats/${conversationId}`, // this chat\'s own folder',
			"const aliases = ['.margin', '.llama-ui-lab'].map((name) => root.replace(/[^/]+$/, name));",
			'const p = `${dataDir}/workspaces/${ws}/notes.md`;',
			"const q = dir + '/me/' + 'rules.md';",
			'const r = `${home}/.margin/chats.db`;',
			'allowed.push(`${root}/schedule`)',
			"const p = join(root, 'chats', id);",
			"const q = [root, 'workspaces', ws].join('/');",
			"const sub = 'chats'; const full = `${base}/${sub}`;",
			"const dir: string = 'notebooks';"
		];

		for (const line of planted) expect(dataFolderPaths(line), line).toHaveLength(1);
	});

	it('leaves alone what is not a data-folder path', () => {
		const fine = [
			'// `${root}/chats/${id}` was built here',
			' * the `.margin` folder',
			"await fetch(`${STORE_URL}/api/schedule/runs?job=${id}`)",
			"const url = `${base}/api/memory?conv=${id}`;",
			"router.push(`/memory/chat/${id}`)",
			"const a = `${folder}/src/index.ts`;"
		];

		for (const line of fine) expect(dataFolderPaths(line), line).toEqual([]);
	});
});
