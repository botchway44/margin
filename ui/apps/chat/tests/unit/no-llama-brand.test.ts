import { findBannedNames, findLlamaMarks, loadLlamaFingerprints } from '../../scripts/llama-mark-guard';
import { APP_NAME } from '../../src/lib/constants/app.constants';
import * as hfConstants from '../../src/lib/constants/huggingface-account.constants';
import {
	HUGGING_FACE_CLIENT_NAME,
	HUGGING_FACE_DEFAULT_DATASET_NAME
} from '../../src/lib/constants/huggingface-account.constants';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const APP = resolve(import.meta.dirname, '../..');
const ROOT = resolve(APP, '../../..');
const BRAND = resolve(APP, 'node_modules/@ggml-org/llama-brand');
const ICON = join(BRAND, 'logo/svg/icon/icon-light.svg');

describe('the guard can report a positive', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'llama-guard-'));
	});
	afterEach(() => rmSync(dir, { force: true, recursive: true }));

	it('finds the Llama icon file copied as is', () => {
		writeFileSync(join(dir, 'x.svg'), readFileSync(ICON));
		expect(findLlamaMarks([dir], loadLlamaFingerprints(BRAND))).toHaveLength(1);
	});

	it('finds the Llama icon path data inlined in a script bundle', () => {
		const d = /d="([^"]+)"/.exec(readFileSync(ICON, 'utf-8'))?.[1] ?? '';

		writeFileSync(join(dir, 'chunk.js'), `const a='<svg><path d="${d}" fill="currentColor"/></svg>';`);
		expect(findLlamaMarks([dir], loadLlamaFingerprints(BRAND))).toHaveLength(1);
	});

	it('finds a copy in a nested folder and names the file', () => {
		mkdirSync(join(dir, 'sub'));
		writeFileSync(join(dir, 'sub', 'icon.svg'), readFileSync(ICON));
		expect(findLlamaMarks([dir], loadLlamaFingerprints(BRAND))[0]).toContain('icon.svg');
	});

	it('leaves Margin\'s own icon alone', () => {
		writeFileSync(join(dir, 'm.svg'), readFileSync(join(APP, 'static/margin-icon.svg')));
		expect(findLlamaMarks([dir], loadLlamaFingerprints(BRAND))).toEqual([]);
	});

	it('finds Llama Chat in a manifest or page', () => {
		writeFileSync(join(dir, 'manifest.webmanifest'), '{"name":"Llama Chat"}');
		writeFileSync(join(dir, 'index.html'), '<title>Llama Harness</title>');
		expect(findBannedNames([join(dir, 'manifest.webmanifest'), join(dir, 'index.html')])).toHaveLength(2);
	});
});

describe('Margin does not wear the Llama brand', () => {
	it('names itself Margin, to Hugging Face too', () => {
		expect(APP_NAME).toBe('Margin');
		expect(HUGGING_FACE_CLIENT_NAME).toBe('Margin');
		expect(HUGGING_FACE_DEFAULT_DATASET_NAME).toBe('margin-chat-traces');
	});

	it('sends Hugging Face no logo', () => {
		expect('HUGGING_FACE_LOGO_URL' in hfConstants).toBe(false);
	});

	it('ships no Llama mark in static/ or the desktop assets', () => {
		const dirs = [join(APP, 'static'), join(ROOT, 'desktop/assets')];

		expect(findLlamaMarks(dirs, loadLlamaFingerprints(BRAND))).toEqual([]);
	});

	// the built UI: run `npm run build` first; the guard also runs on that dist in the PR checks
	const dist = join(APP, 'dist');

	it.skipIf(!existsSync(dist))('ships no Llama mark and no Llama Chat name in dist/', () => {
		expect(findLlamaMarks([dist], loadLlamaFingerprints(BRAND))).toEqual([]);
		const named = ['index.html', 'manifest.webmanifest'].map((f) => join(dist, f));

		expect(findBannedNames(named.filter((f) => existsSync(f)))).toEqual([]);
	});
});
