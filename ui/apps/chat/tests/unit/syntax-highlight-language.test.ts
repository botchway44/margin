import { getLanguageFromFilename } from '#lib/utils/syntax-highlight-language.ts';
import { describe, expect, it } from 'vitest';

describe('getLanguageFromFilename', () => {
	it('returns correct language for common JS/TS extensions', () => {
		expect(getLanguageFromFilename('app.js')).toBe('javascript');
		expect(getLanguageFromFilename('app.mjs')).toBe('javascript');
		expect(getLanguageFromFilename('app.cjs')).toBe('javascript');
		expect(getLanguageFromFilename('app.ts')).toBe('typescript');
		expect(getLanguageFromFilename('app.mts')).toBe('typescript');
		expect(getLanguageFromFilename('app.cts')).toBe('typescript');
		expect(getLanguageFromFilename('app.jsx')).toBe('javascript');
		expect(getLanguageFromFilename('app.tsx')).toBe('typescript');
	});

	it('returns correct language for web and data format extensions', () => {
		expect(getLanguageFromFilename('index.html')).toBe('html');
		expect(getLanguageFromFilename('index.htm')).toBe('html');
		expect(getLanguageFromFilename('style.css')).toBe('css');
		expect(getLanguageFromFilename('style.scss')).toBe('scss');
		expect(getLanguageFromFilename('style.less')).toBe('less');
		expect(getLanguageFromFilename('App.vue')).toBe('html');
		expect(getLanguageFromFilename('App.svelte')).toBe('html');
		expect(getLanguageFromFilename('data.json')).toBe('json');
		expect(getLanguageFromFilename('data.xml')).toBe('xml');
		expect(getLanguageFromFilename('config.yaml')).toBe('yaml');
		expect(getLanguageFromFilename('config.yml')).toBe('yaml');
		expect(getLanguageFromFilename('config.toml')).toBe('ini');
		expect(getLanguageFromFilename('data.csv')).toBe('plaintext');
	});

	it('returns correct language for programming languages', () => {
		expect(getLanguageFromFilename('main.py')).toBe('python');
		expect(getLanguageFromFilename('Main.java')).toBe('java');
		expect(getLanguageFromFilename('main.kt')).toBe('kotlin');
		expect(getLanguageFromFilename('main.kts')).toBe('kotlin');
		expect(getLanguageFromFilename('main.cpp')).toBe('cpp');
		expect(getLanguageFromFilename('main.c')).toBe('c');
		expect(getLanguageFromFilename('header.h')).toBe('cpp');
		expect(getLanguageFromFilename('header.hpp')).toBe('cpp');
		expect(getLanguageFromFilename('main.rs')).toBe('rust');
		expect(getLanguageFromFilename('main.go')).toBe('go');
		expect(getLanguageFromFilename('main.rb')).toBe('ruby');
	});

	it('returns correct language for shell extensions', () => {
		expect(getLanguageFromFilename('script.sh')).toBe('bash');
		expect(getLanguageFromFilename('script.bash')).toBe('bash');
		expect(getLanguageFromFilename('script.zsh')).toBe('bash');
		expect(getLanguageFromFilename('script.bat')).toBe('dos');
		expect(getLanguageFromFilename('script.cmd')).toBe('dos');
		expect(getLanguageFromFilename('script.ps1')).toBe('powershell');
	});

	it('returns correct language for markup and config extensions', () => {
		expect(getLanguageFromFilename('README.md')).toBe('markdown');
		expect(getLanguageFromFilename('README.markdown')).toBe('markdown');
		expect(getLanguageFromFilename('paper.tex')).toBe('latex');
		expect(getLanguageFromFilename('paper.latex')).toBe('latex');
		expect(getLanguageFromFilename('config.ini')).toBe('ini');
		expect(getLanguageFromFilename('config.cfg')).toBe('ini');
		expect(getLanguageFromFilename('config.conf')).toBe('ini');
		expect(getLanguageFromFilename('Dockerfile.dockerfile')).toBe('dockerfile');
		expect(getLanguageFromFilename('nginx.conf.nginx')).toBe('nginx');
	});

	it('returns correct language for other extensions', () => {
		expect(getLanguageFromFilename('schema.graphql')).toBe('graphql');
		expect(getLanguageFromFilename('schema.gql')).toBe('graphql');
		expect(getLanguageFromFilename('service.proto')).toBe('protobuf');
		expect(getLanguageFromFilename('changes.diff')).toBe('diff');
		expect(getLanguageFromFilename('changes.patch')).toBe('diff');
		expect(getLanguageFromFilename('app.log')).toBe('plaintext');
		expect(getLanguageFromFilename('notes.txt')).toBe('plaintext');
		expect(getLanguageFromFilename('query.sql')).toBe('sql');
	});

	it('is case-insensitive for extensions', () => {
		expect(getLanguageFromFilename('APP.JS')).toBe('javascript');
		expect(getLanguageFromFilename('APP.TS')).toBe('typescript');
		expect(getLanguageFromFilename('APP.PY')).toBe('python');
		expect(getLanguageFromFilename('INDEX.HTML')).toBe('html');
	});

	it('returns plaintext for unknown extensions', () => {
		expect(getLanguageFromFilename('file.xyz')).toBe('plaintext');
		expect(getLanguageFromFilename('file.unknown')).toBe('plaintext');
	});

	it('returns plaintext for filenames without a recognized extension', () => {
		expect(getLanguageFromFilename('Makefile')).toBe('plaintext');
		expect(getLanguageFromFilename('noextension')).toBe('plaintext');
	});

	it('handles filenames with multiple dots by using the last extension', () => {
		expect(getLanguageFromFilename('archive.tar.gz')).toBe('plaintext');
		expect(getLanguageFromFilename('test.spec.ts')).toBe('typescript');
		expect(getLanguageFromFilename('component.test.tsx')).toBe('typescript');
	});
});
