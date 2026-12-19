import { describe, expect, it } from 'vitest';
import { buildFolderMap, describeFile, type MapFile } from '../src/folder-map.js';

function file(path: string, bytes: number, head: string): MapFile {
	return { path, bytes, head };
}

describe('buildFolderMap', () => {
	it('matches the brief example', () => {
		const map = buildFolderMap(
			[
				file('README.md', 3000, '# Margin CLI\n\nMargin is a small CLI.'),
				file('src/guard.ts', 1200, 'export const LIVE_PORTS = [8080];\nexport function refuseLiveUrl() {}'),
				file('src/cli.ts', 4100, '/**\n * Entry point: parses the flags and runs a command.\n */')
			],
			100000
		);
		expect(map).toBe(
			[
				'src/ (2 files, 5.3 kB)',
				'  cli.ts  4.1 kB  Entry point: parses the flags and runs a command',
				'  guard.ts  1.2 kB  exports LIVE_PORTS, refuseLiveUrl',
				'README.md  3 kB  # Margin CLI'
			].join('\n')
		);
	});

	it('formats sizes as B, kB and MB', () => {
		const map = buildFolderMap(
			[file('f0.txt', 812, ''), file('f1.txt', 4100, ''), file('f2.txt', 1200000, '')],
			10000
		);
		expect(map).toContain('f0.txt  812 B');
		expect(map).toContain('f1.txt  4.1 kB');
		expect(map).toContain('f2.txt  1.2 MB');
	});

	it('keeps a file with no head, without a description', () => {
		const map = buildFolderMap([file('src/empty.ts', 42, '')], 1000);
		expect(map).toBe('src/ (1 file, 42 B)\n  empty.ts  42 B');
	});

	it('uses the first comment sentence, up to 80 characters', () => {
		expect(describeFile('a.ts', '/** First. Second. */')).toBe('First');
		expect(describeFile('a.ts', '// hello there\nconst x = 1')).toBe('hello there');
		expect(describeFile('a.py', '# Top note\nimport x')).toBe('Top note');
		expect(describeFile('a.py', '"""Say hi.\nmore"""')).toBe('Say hi');
		const long = describeFile('a.ts', `/** ${'word '.repeat(30)} */`);
		expect(long.length).toBeLessThanOrEqual(80);
	});

	it('lists exports for code files, at most five names', () => {
		expect(describeFile('a.ts', 'export interface Foo {}\nexport type Bar = 1;\nexport class Baz {}\nexport function qux() {}')).toBe(
			'exports Foo, Bar, Baz, qux'
		);
		const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => `export const ${n} = 1;`).join('\n');
		expect(describeFile('a.ts', many)).toBe('exports a, b, c, d, e');
	});

	it('finds python defs and classes at column zero only', () => {
		expect(describeFile('a.py', 'def one():\n\tclass Two:\n\t\tx = 1\n\ndef three():\n\t\tpass\n')).toBe('exports one, three');
	});

	it('uses the first heading of markdown and top-level json keys', () => {
		expect(describeFile('a.md', 'Intro\n\n# Title\n')).toBe('# Title');
		expect(describeFile('a.json', '{"zeta": 1, "alpha": 2}')).toBe('keys zeta, alpha');
		expect(describeFile('a.json', '{oops')).toBe('');
	});

	it('has no description for other file types or empty heads', () => {
		expect(describeFile('notes.txt', 'hello there')).toBe('');
		expect(describeFile('a.ts', '')).toBe('');
	});

	it('ignores junk folders and dotfiles, except .github', () => {
		const map = buildFolderMap(
			[
				file('node_modules/x/index.js', 10, '// x'),
				file('.git/config', 10, '// x'),
				file('dist/app.js', 10, '// x'),
				file('build/out.js', 10, '// x'),
				file('.venv/lib/a.py', 10, '// x'),
				file('pkg/__pycache__/a.pyc', 10, '// x'),
				file('.env', 10, '// x'),
				file('.github/workflows/ci.yml', 10, '// CI workflow'),
				file('src/ok.ts', 10, '// ok')
			],
			100000
		);
		expect(map).toContain('.github/ (1 file, 10 B)');
		expect(map).toContain('ci.yml  10 B  CI workflow');
		expect(map).toContain('ok.ts  10 B  ok');
		expect(map).not.toContain('index.js');
		expect(map).not.toContain('.env');
		expect(map).not.toContain('a.pyc');
	});

	it('fits the token budget and is stable under shuffling', () => {
		const files: MapFile[] = [];
		for (let i = 0; i < 500; i++) {
			files.push(file(`feat${i % 25}/module${i}.ts`, 500, `// Module ${i} does things and explains them at length here.`));
		}
		const budget = 800;
		const map = buildFolderMap(files, budget);
		expect(map.length / 3.5).toBeLessThanOrEqual(budget);
		const shuffled = [...files].sort((a, b) => (a.path < b.path ? 1 : -1));
		expect(buildFolderMap(shuffled, budget)).toBe(map);
	});
});
