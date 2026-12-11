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

test('each README picture comes in a dark and a light version, both under 400 KB', () => {
	const shown = refs('README.md').filter((r) => r.ref.startsWith('docs/images/'));
	// a screenshot is shown through <picture> and has a -light version; a diagram (a plain image that links to its SVG) has one picture only
	const names = new Set(shown.filter((r) => r.ref.endsWith('-light.png')).map((r) => r.ref.replace(/-light\.png$/, '')));
	for (const n of names) {
		for (const f of [`${n}.png`, `${n}-light.png`]) {
			const p = path.join(root, f);
			assert.ok(fs.existsSync(p), `${f} is missing`);
			assert.ok(fs.statSync(p).size < 400 * 1024, `${f} is over 400 KB`);
		}
	}
	assert.ok(names.size >= 11);
});
