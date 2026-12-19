/**
 * folder-map: a deterministic MAP of the working folder for small windows (C-469 W2). Instead of reading files to find things, the model reads this
 * map: one line per file, built by code. Folders come first (sorted), then files, indented two spaces per level; each file gets its size and, at
 * most, one line of description. The result never exceeds `budgetTokens` (3.5 characters per token): over budget, descriptions go first, then
 * folders collapse to one line, biggest first. Nothing is ever cut mid-line.
 */
import { COMPACTION } from './constants/compaction.js';

export interface MapFile {
	path: string;
	bytes: number;
	head: string;
}

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.venv', '__pycache__']);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.py', '.svelte', '.go', '.rs']);

function isIgnoredFile(path: string): boolean {
	const parts = path.split('/');
	const name = parts[parts.length - 1];
	for (const part of parts.slice(0, -1)) {
		if (IGNORED_DIRS.has(part)) return true;
	}
	return name.startsWith('.') && !path.startsWith('.github/');
}

function formatSize(bytes: number): string {
	if (bytes < 1000) return `${bytes} B`;
	if (bytes < 1000000) return `${trimOne(bytes / 1000)} kB`;
	return `${trimOne(bytes / 1000000)} MB`;
}

function trimOne(n: number): string {
	return n.toFixed(1).replace(/\.0$/, '');
}

function extOf(path: string): string {
	const name = path.split('/').pop() ?? '';
	const dot = name.lastIndexOf('.');
	return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

function firstSentence(text: string): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	if (clean === '') return '';
	const cut = clean.match(/^.*?[.!?](?=\s|$)/);
	const sentence = (cut ? cut[0] : clean).replace(/[.!?]$/, '');
	return sentence.length > 80 ? sentence.slice(0, 80).trimEnd() : sentence;
}

function commentSentence(head: string): string {
	const block = head.match(/^\s*\/\*\*([\s\S]*?)\*\//);
	if (block) return firstSentence(block[1].replace(/^[ \t]*\*[ \t]?/gm, ''));
	const line = head.match(/^\s*\/\/[ \t]?([^\n]*)/);
	if (line) return firstSentence(line[1]);
	const hash = head.match(/^\s*#(?!#|[!])[ \t]?([^\n]*)/);
	if (hash) return firstSentence(hash[1]);
	const doc = head.match(/^\s*"""([\s\S]*?)(?:"""|$)/);
	if (doc) return firstSentence(doc[1]);
	return '';
}

function exportNames(head: string, ext: string): string {
	const patterns: RegExp[] = [];
	if (ext === '.py') patterns.push(/^def\s+(\w+)/gm, /^class\s+(\w+)/gm);
	else if (ext === '.go') patterns.push(/\bfunc\s+(\w+)/g);
	else if (ext === '.rs') patterns.push(/\b(?:fn|struct|enum|trait)\s+(\w+)/g);
	else patterns.push(/\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g);
	const names: string[] = [];
	for (const re of patterns) {
		let m: RegExpExecArray | null;
		while ((m = re.exec(head)) !== null && names.length < 5) {
			if (m[1] && !names.includes(m[1])) names.push(m[1]);
		}
	}
	return names.length === 0 ? '' : `exports ${names.join(', ')}`;
}

function firstHeading(head: string): string {
	const m = head.match(/^#{1,6}\s+\S[^\n]*/m);
	return m ? m[0].trimEnd() : '';
}

function jsonKeys(head: string): string {
	let keys: string[];
	try {
		keys = Object.keys(JSON.parse(head));
	} catch {
		return '';
	}
	return keys.length === 0 ? '' : `keys ${keys.slice(0, 5).join(', ')}`;
}

export function describeFile(path: string, head: string): string {
	const ext = extOf(path);
	if (ext === '.md') return firstHeading(head);
	if (ext === '.json') return jsonKeys(head);
	const comment = commentSentence(head);
	if (comment !== '') return comment;
	if (CODE_EXTS.has(ext)) return exportNames(head, ext);
	return '';
}

interface TreeNode {
	name: string;
	files: MapFile[];
	dirs: Map<string, TreeNode>;
}

function buildTree(files: MapFile[]): TreeNode {
	const root: TreeNode = { name: '', files: [], dirs: new Map() };
	for (const f of files) {
		const parts = f.path.split('/');
		let node = root;
		for (const dir of parts.slice(0, -1)) {
			let next = node.dirs.get(dir);
			if (!next) {
				next = { name: dir, files: [], dirs: new Map() };
				node.dirs.set(dir, next);
			}
			node = next;
		}
		node.files.push(f);
	}
	return root;
}

function subtreeStats(node: TreeNode): { files: number; bytes: number } {
	let files = node.files.length;
	let bytes = node.files.reduce((sum, f) => sum + f.bytes, 0);
	for (const child of node.dirs.values()) {
		const s = subtreeStats(child);
		files += s.files;
		bytes += s.bytes;
	}
	return { files, bytes };
}

interface RenderOptions {
	descriptions: boolean;
	collapsed: Set<TreeNode>;
	dropDesc?: Set<string>;
}

function renderNode(node: TreeNode, depth: number, opts: RenderOptions, out: string[]): void {
	const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
	for (const dir of dirs) {
		const stats = subtreeStats(dir);
		const indent = '  '.repeat(depth);
		if (opts.collapsed.has(dir)) {
			out.push(`${indent}${dir.name}/ (${stats.files} ${stats.files === 1 ? 'file' : 'files'}, ${formatSize(stats.bytes)})`);
			continue;
		}
		out.push(`${indent}${dir.name}/ (${stats.files} ${stats.files === 1 ? 'file' : 'files'}, ${formatSize(stats.bytes)})`);
		renderNode(dir, depth + 1, opts, out);
	}
	const files = [...node.files].sort((a, b) => a.path.split('/').pop()!.localeCompare(b.path.split('/').pop()!));
	for (const f of files) {
		const name = f.path.split('/').pop() ?? f.path;
		const desc = opts.descriptions && !opts.dropDesc?.has(f.path) ? describeFile(f.path, f.head) : '';
		const indent = '  '.repeat(depth);
		out.push(desc === '' ? `${indent}${name}  ${formatSize(f.bytes)}` : `${indent}${name}  ${formatSize(f.bytes)}  ${desc}`);
	}
}

function subtreeFiles(node: TreeNode): MapFile[] {
	const out = [...node.files];
	for (const child of node.dirs.values()) out.push(...subtreeFiles(child));
	return out;
}

export function buildFolderMap(files: MapFile[], budgetTokens: number): string {
	const kept = files.filter((f) => !isIgnoredFile(f.path));
	const root = buildTree(kept);
	const limit = budgetTokens * COMPACTION.CHARS_PER_TOKEN;
	const render = (descriptions: boolean, collapsed: Set<TreeNode>, dropDesc?: Set<string>): string => {
		const out: string[] = [];
		renderNode(root, 0, { descriptions, collapsed, dropDesc }, out);
		return out.join('\n');
	};
	const fits = (text: string): boolean => text.length <= limit;

	let text = render(true, new Set());
	if (fits(text)) return text;

	const dirs: { node: TreeNode; path: string }[] = [];
	const collect = (node: TreeNode, prefix: string): void => {
		for (const d of node.dirs.values()) {
			const path = `${prefix}${d.name}/`;
			dirs.push({ node: d, path });
			collect(d, path);
		}
	};
	collect(root, '');
	const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	const bySize = [...dirs].sort((a, b) => subtreeStats(b.node).bytes - subtreeStats(a.node).bytes || byPath(a, b));

	for (let i = 0; i < bySize.length; i++) {
		const dropDesc = new Set<string>();
		for (const d of bySize.slice(0, i + 1)) {
			for (const f of subtreeFiles(d.node)) dropDesc.add(f.path);
		}
		text = render(true, new Set(), dropDesc);
		if (fits(text)) return text;
	}
	text = render(false, new Set());
	if (fits(text)) return text;

	const byFiles = [...dirs].sort((a, b) => subtreeStats(b.node).files - subtreeStats(a.node).files || byPath(a, b));
	for (let i = 0; i < byFiles.length; i++) {
		text = render(false, new Set(byFiles.slice(0, i + 1).map((d) => d.node)));
		if (fits(text)) return text;
	}
	return render(false, new Set(dirs.map((d) => d.node)));
}
