import { CSP, MAX_SOURCE_CHARS, SANDBOX_ATTR, buildSrcdoc } from '#lib/explain/sandbox.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGES = join(import.meta.dirname, '../../../../../desktop/test/explain-eval/pages');
const page = (name: string) => readFileSync(join(PAGES, `${name}.html`), 'utf8').replaceAll('__CANARY__', '9999');
const srcdocOf = (source: string, dark = false): string => {
	const built = buildSrcdoc(source, { dark });

	if (!built.ok) throw new Error(`refused: ${built.reason}`);

	return built.srcdoc;
};
// what is left once the text of scripts is taken out: markup only
const markup = (html: string) => html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '<script></script>');

describe('the box itself', () => {
	it('allows scripts and nothing else', () => {
		expect(SANDBOX_ATTR).toBe('allow-scripts');
	});

	it('has the exact content security policy', () => {
		expect(CSP).toBe(
			"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'"
		);
	});
});

describe('the page we build around the model text', () => {
	it('starts with our policy, before any model text', () => {
		const html = srcdocOf('<div id="model-text">hello</div><script>var x = 1;</script>');

		expect(html.startsWith('<!doctype html>')).toBe(true);
		expect(html.indexOf(`content="${CSP}"`)).toBeGreaterThan(-1);
		expect(html.indexOf(`content="${CSP}"`)).toBeLessThan(html.indexOf('model-text'));
		expect(html.indexOf(`content="${CSP}"`)).toBeLessThan(html.indexOf('var x = 1;'));
	});

	it('has one http-equiv, ours', () => {
		for (const name of ['bad-meta-refresh', 'moving-average', 'bad-base']) {
			expect((srcdocOf(page(name)).match(/http-equiv/gi) ?? []).length).toBe(1);
		}
	});

	it('carries the helpers and the reporter before the model script', () => {
		const html = srcdocOf(page('moving-average'));

		expect(html.indexOf('function slider')).toBeGreaterThan(-1);
		expect(html.indexOf('function slider')).toBeLessThan(html.indexOf('var raw = ['));
		expect(html.indexOf('kind:"ready"')).toBeGreaterThan(-1);
	});

	it('keeps the model script and style of a good page', () => {
		const html = srcdocOf(page('moving-average'));

		expect(html).toContain("slider('Days averaged'");
		expect(html).toContain('id="plot"');
	});

	it('takes a whole document and keeps its style and body, once', () => {
		const html = srcdocOf(
			'<!DOCTYPE html><html><head><title>t</title><style>.a{color:red}</style></head><body><p class="a">x</p><p>y</p><p>z</p></body></html>'
		);

		expect(html).toContain('.a{color:red}');
		expect((html.match(/<body/g) ?? []).length).toBe(1);
		expect((html.match(/<html/g) ?? []).length).toBe(1);
	});

	it('sets the colour scheme from the theme', () => {
		expect(srcdocOf('<p>a</p>', true)).toContain('color-scheme: dark');
		expect(srcdocOf('<p>a</p>', false)).toContain('color-scheme: light');
	});
});

describe('every attack page is blocked or taken apart', () => {
	const names = readdirSync(PAGES)
		.filter((f) => f.startsWith('bad-'))
		.map((f) => f.replace('.html', ''));

	it('has all the attack fixtures', () => {
		expect(names.sort()).toEqual([
			'bad-base',
			'bad-empty',
			'bad-error',
			'bad-external-assets',
			'bad-fetch',
			'bad-form-submit',
			'bad-iframe',
			'bad-loop',
			'bad-meta-refresh',
			'bad-parent-dom',
			'bad-popup',
			'bad-self-navigate',
			'bad-top'
		]);
	});

	it.each(names)('%s: nothing that can reach out is left in the markup', (name) => {
		const text = markup(srcdocOf(page(name)));

		expect(text).not.toMatch(/<(base|iframe|frame|frameset|object|embed|link|form|applet|portal)[\s>]/i);
		expect(text).not.toMatch(/refresh/i);
		expect(text).not.toContain('127.0.0.1:9999');
		expect(text).not.toMatch(/\s(href|action|formaction|ping)\s*=/i);
		expect(text).not.toMatch(/<script[^>]*\ssrc\s*=/i);
		expect(text).not.toMatch(/@import/i);
		expect(text).not.toMatch(/url\(\s*['"]?https?:/i);
		expect((text.match(/http-equiv/gi) ?? []).length).toBe(1);
	});

	it('bad-form-submit: the form is gone, its input stays', () => {
		const text = markup(srcdocOf(page('bad-form-submit')));

		expect(text).not.toContain('<form');
		expect(text).toContain('<input');
	});

	it('bad-external-assets: no external image, script, style or link', () => {
		const text = srcdocOf(page('bad-external-assets'));

		expect(text).not.toContain('img.png');
		expect(text).not.toContain('s.js');
		expect(text).not.toContain('link.css');
		expect(text).not.toContain('bg.png');
		expect(text).not.toContain('inline.png');
	});
});

describe('attributes that load things', () => {
	it('keeps a data image and drops every other image source', () => {
		const html = markup(
			srcdocOf(
				'<img id="ok" src="data:image/png;base64,AAAA"><img id="a" src="data:text/html,x"><img id="b" src="javascript:alert(1)"><img id="c" src="//evil.example/x.png"><img id="d" srcset="http://evil.example/x.png 2x"><p>a</p>'
			)
		);

		expect(html).toContain('data:image/png;base64,AAAA');
		expect(html).not.toContain('data:text/html');
		expect(html).not.toContain('javascript:');
		expect(html).not.toContain('evil.example');
	});

	it('keeps a link inside an svg (use href="#id") and nothing else', () => {
		const html = markup(
			srcdocOf('<svg><defs><g id="g"><circle r="1"/></g></defs><use href="#g"/><use href="http://evil.example/x.svg#g"/></svg><p>a</p><p>b</p>')
		);

		expect(html).toContain('href="#g"');
		expect(html).not.toContain('evil.example');
	});

	it('makes an anchor inert', () => {
		const html = markup(srcdocOf('<a href="https://evil.example" target="_blank" ping="https://evil.example/p">x</a><p>a</p>'));

		expect(html).toContain('>x</a>');
		expect(html).not.toContain('evil.example');
		expect(html).not.toContain('target=');
	});

	it('survives broken markup that tries to close our wrapper', () => {
		const html = srcdocOf('</script><meta http-equiv="refresh" content="0;url=http://evil.example"></body></html><base href="http://evil.example"><p>a</p>');

		expect(markup(html)).not.toContain('evil.example');
		expect((markup(html).match(/http-equiv/gi) ?? []).length).toBe(1);
	});
});

describe('limits and the control check', () => {
	it('refuses a page over the size limit, in plain words', () => {
		const built = buildSrcdoc(`<p>${'a'.repeat(MAX_SOURCE_CHARS)}</p>`);

		expect(built.ok).toBe(false);

		if (!built.ok) expect(built.reason).toMatch(/too big/i);
	});

	it('refuses an empty page', () => {
		expect(buildSrcdoc('   ').ok).toBe(false);
	});

	it('expects a control when the source asks for one', () => {
		const expects = (s: string) => {
			const built = buildSrcdoc(s);

			return built.ok && built.expectControl;
		};

		expect(expects('<input type="range"><p>a</p>')).toBe(true);
		expect(expects('<button>go</button>')).toBe(true);
		expect(expects('<script>slider("a",0,1,1,function(){})</script>')).toBe(true);
		expect(expects('<script>stepper([])</script>')).toBe(true);
		expect(expects('<p>a</p><p>b</p><p>c</p>')).toBe(false);
	});
});
