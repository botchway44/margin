'use strict';
// The README (and every doc) may only show pictures that exist, and each picture that has a dark version has its light one too
// (the README switches with <picture> and prefers-color-scheme). Run: node --test desktop/test/readme-images.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const docs = ['README.md', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => path.join('docs', f))];
const refs = (file) => {
	const text = fs.readFileSync(path.join(root, file), 'utf8');
	const found = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]);
	for (const m of text.matchAll(/(?:src|srcset)="([^"]+)"/g)) found.push(m[1]);
	return found.filter((r) => !/^(https?:|data:)/.test(r)).map((r) => ({ file, ref: r, abs: path.resolve(root, path.dirname(file), r) }));
};

test('every picture a doc shows exists', () => {
	const all = docs.flatMap(refs);
	assert.ok(all.length >= 12, `expected the README to show at least 12 pictures, found ${all.length}`);
	const missing = all.filter((r) => !fs.existsSync(r.abs)).map((r) => `${r.file} -> ${r.ref}`);
	assert.deepStrictEqual(missing, []);
});

const pairs = (file, prefix) => {
	// every <picture> in a doc: a dark source and a light img, both existing and under 400 KB
	const text = fs.readFileSync(path.join(root, file), 'utf8');
	const found = [...text.matchAll(/<picture><source[^>]*srcset="([^"]+)"[^>]*><img[^>]*src="([^"]+)"/g)];
	for (const [, dark, light] of found) {
		assert.ok(dark.startsWith(prefix) && light.startsWith(prefix), `${file}: ${dark} is not under ${prefix}`);
		assert.strictEqual(light, dark.replace(/\.png$/, '-light.png'), `${file}: ${dark} has no matching light picture`);
		for (const f of [dark, light]) {
			const p = path.resolve(root, path.dirname(file), f);
			assert.ok(fs.existsSync(p), `${f} is missing`);
			assert.ok(fs.statSync(p).size < 400 * 1024, `${f} is over 400 KB`);
		}
	}
	// a plain image outside a <picture> is only allowed for a diagram, which links to its SVG
	const plain = refs(file).filter((r) => r.ref.startsWith(prefix) && r.ref.endsWith('.png') && !found.some((f) => f[1] === r.ref || f[2] === r.ref));
	assert.deepStrictEqual(plain.filter((r) => !/\/(mem|install|release|arch)[a-z]*-\d/.test(r.ref)).map((r) => r.ref), []);
	return found.length;
};

test('each README picture comes in a dark and a light version, both under 400 KB', () => {
	assert.strictEqual(pairs('README.md', 'docs/images/'), 5, 'the README shows five screenshots (the hero and four in the table); the rest live in docs/SCREENSHOTS.md');
});

test('docs/SCREENSHOTS.md shows every screenshot as a dark and light pair and is linked from the README', () => {
	assert.ok(fs.existsSync(path.join(root, 'docs/SCREENSHOTS.md')), 'docs/SCREENSHOTS.md is missing');
	assert.ok(pairs('docs/SCREENSHOTS.md', 'images/') >= 11);
	assert.match(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), /\]\(docs\/SCREENSHOTS\.md\)/);
});

test('docs/MEMORY.md holds the full memory write-up with its picture, and the README links to it', () => {
	const mem = fs.readFileSync(path.join(root, 'docs/MEMORY.md'), 'utf8');
	assert.match(mem, /!\[[^\]]*\]\(images\/mem-01-layers\.png\)/);
	assert.match(mem, /Learn from my chats/);
	const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
	assert.match(readme, /\]\(docs\/MEMORY\.md\)/);
	assert.ok(!/Learn from my chats/.test(readme.split('## Memory')[1].split('\n## ')[0]), 'the daily-job line lives in docs/MEMORY.md, not the README');
});
