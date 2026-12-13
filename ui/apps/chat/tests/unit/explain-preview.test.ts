import { buildPreviewSrcdoc, isBlockedMessage, PREVIEW_BLOCKED_NOTE } from '#lib/explain/preview.ts';
import { cspFor, SANDBOX_ATTR } from '#lib/explain/sandbox.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGES = join(import.meta.dirname, '../../../../../desktop/test/explain-eval/pages');
const nonceOf = (html: string) => /script-src 'nonce-([0-9a-f]{32})'/.exec(html)?.[1] ?? '';
const scriptTags = (html: string) => html.match(/<script[^>]*>/gi) ?? [];

describe('the code preview page uses the one box', () => {
	it('starts with the exact policy of the drawing box, before any model text', () => {
		const { srcdoc } = buildPreviewSrcdoc('<div id="model-text">hi</div><script>var x = 1;</script>');
		const nonce = nonceOf(srcdoc);
		const meta = `<meta http-equiv="Content-Security-Policy" content="${cspFor(nonce)}">`;

		expect(nonce).toHaveLength(32);
		expect(srcdoc.indexOf(meta)).toBeGreaterThan(-1);
		expect(srcdoc.indexOf(meta)).toBeLessThan(srcdoc.indexOf('model-text'));
		expect(srcdoc.indexOf(meta)).toBeLessThan(srcdoc.indexOf('var x = 1;'));
		expect(cspFor(nonce)).toBe(
			`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'`
		);
		expect(cspFor(nonce)).not.toMatch(/script-src[^;]*unsafe-inline/);
		expect(cspFor(nonce)).not.toContain('unsafe-eval');
	});

	it('puts the page nonce on every script and only on scripts; a nonce the model wrote is replaced', () => {
		const { srcdoc } = buildPreviewSrcdoc('<button onclick="go()">go</button><script nonce="stolen">var x = 1;</script><p nonce="q">t</p>');
		const nonce = nonceOf(srcdoc);
		const tags = scriptTags(srcdoc);

		expect(tags.length).toBeGreaterThanOrEqual(3);
		for (const tag of tags) expect(tag).toBe(`<script nonce="${nonce}">`);
		expect(srcdoc).not.toContain('stolen');
		expect(srcdoc).not.toContain('nonce="q"');
		expect(srcdoc).not.toMatch(/\son[a-z]+=/i);
	});

	it('uses a new nonce for every page', () => {
		expect(nonceOf(buildPreviewSrcdoc('<p>a</p>').srcdoc)).not.toBe(nonceOf(buildPreviewSrcdoc('<p>a</p>').srcdoc));
	});

	it('has one http-equiv, ours, whatever the model wrote', () => {
		const html = buildPreviewSrcdoc('<meta http-equiv="refresh" content="0;url=http://x"><p>a</p>').srcdoc;

		expect((html.match(/http-equiv/gi) ?? []).length).toBe(1);
	});

	it('removes the WebRTC classes before any model script', () => {
		const { srcdoc } = buildPreviewSrcdoc(readFileSync(join(PAGES, 'bad-webrtc.html'), 'utf8'));

		expect(srcdoc.indexOf('"RTCPeerConnection"')).toBeGreaterThan(-1);
		expect(srcdoc.indexOf('"RTCPeerConnection"')).toBeLessThan(srcdoc.indexOf('new RTCPeerConnection'));
	});

	it('the dialog makes its frame only through mountPreview (which uses createSandboxFrame), with no attribute or srcdoc of its own', () => {
		const dialog = readFileSync(join(import.meta.dirname, '../../src/lib/components/app/dialogs/DialogCodePreview.svelte'), 'utf8');

		expect(dialog).toContain('mountPreview(');
		expect(dialog).not.toMatch(/sandbox\s*=|setAttribute\(\s*'sandbox'|\.srcdoc\s*=|<iframe/);
		expect(readFileSync(join(import.meta.dirname, '../../src/lib/explain/preview.ts'), 'utf8')).toContain("createSandboxFrame(built.srcdoc, document, { kind: 'preview'");
		expect(SANDBOX_ATTR).toBe('allow-scripts');
	});
});

describe('what a preview keeps', () => {
	it('keeps inline style, inline scripts, body attributes and a normal layout', () => {
		const { blocked, srcdoc } = buildPreviewSrcdoc(
			'<!DOCTYPE html><html><head><title>t</title><style>.a{color:red}</style></head><body class="dark" style="background:#111"><div class="a"><h1>Hi</h1><table><tr><td>x</td></tr></table></div><script>document.title="x"</script></body></html>'
		);

		expect(blocked).toBe(false);
		expect(srcdoc).toContain('.a{color:red}');
		expect(srcdoc).toContain('<body class="dark" style="background:#111">');
		expect(srcdoc).toContain('<table>');
		expect(srcdoc).toContain('document.title="x"');
	});

	it('keeps data images', () => {
		const { blocked, srcdoc } = buildPreviewSrcdoc('<img src="data:image/png;base64,AAAA" alt="">');

		expect(blocked).toBe(false);
		expect(srcdoc).toContain('data:image/png;base64,AAAA');
	});
});

describe('what a preview cannot load from the internet', () => {
	const cases: Record<string, string> = {
		'css import': '<style>@import url(https://example.com/a.css); p{color:red}</style><p>a</p>',
		'css url': '<style>p{background:url(https://example.com/a.png)}</style><p>a</p>',
		iframe: '<iframe src="https://example.com"></iframe><p>a</p>',
		'protocol-relative image': '<img src="//example.com/a.png">',
		'remote image': '<img src="https://example.com/a.png">',
		'script src': '<script src="https://cdn.example/x.js"></script><p>a</p>',
		'style attribute url': '<p style="background:url(https://example.com/a.png)">a</p>',
		'style sheet': '<link rel="stylesheet" href="https://cdn.example/x.css"><p>a</p>',
		video: '<video src="https://example.com/a.mp4"></video>'
	};

	for (const [name, source] of Object.entries(cases)) {
		it(`says so for a ${name}, and the address is gone`, () => {
			const { blocked, srcdoc } = buildPreviewSrcdoc(source);

			expect(blocked).toBe(true);
			expect(srcdoc.replace(/<meta http-equiv[^>]*>/, '')).not.toMatch(/https?:\/\/|\/\/example|cdn\.example/);
		});
	}

	it('does not complain about a plain link a person might click', () => {
		expect(buildPreviewSrcdoc('<a href="https://example.com">site</a>').blocked).toBe(false);
	});

	it('has the one-line message', () => {
		expect(PREVIEW_BLOCKED_NOTE).toBe("This preview can't load things from the internet.");
		expect(PREVIEW_BLOCKED_NOTE).not.toContain('\n');
	});

	it('reads only the one kind of message from the page', () => {
		expect(isBlockedMessage({ kind: 'blocked' })).toBe(true);
		expect(isBlockedMessage({ kind: 'ready' })).toBe(false);
		expect(isBlockedMessage(null)).toBe(false);
	});

	it('reports a policy refusal from inside the page', () => {
		expect(buildPreviewSrcdoc('<p>a</p>').srcdoc).toContain('securitypolicyviolation');
	});
});

describe('inline handlers become scripts that carry the nonce', () => {
	it('rewrites onclick into addEventListener on the same element', () => {
		const { srcdoc } = buildPreviewSrcdoc('<button id="b" onclick="document.title=\'x\'" onmouseover="y()">go</button><p onclick="z()">p</p>');
		const nonce = nonceOf(srcdoc);

		expect(srcdoc).toMatch(/<button id="b" data-pv-h="0">/);
		expect(srcdoc).toMatch(/<p data-pv-h="1">/);
		expect(srcdoc).toContain('[data-pv-h="0"]');
		expect(srcdoc).toContain('addEventListener("click"');
		expect(srcdoc).toContain('addEventListener("mouseover"');
		expect(srcdoc).toContain("document.title='x'");
		expect(srcdoc).not.toMatch(/\sonclick=/i);
		for (const tag of scriptTags(srcdoc)) expect(tag).toBe(`<script nonce="${nonce}">`);
	});

	it('a handler cannot end our script early', () => {
		const { srcdoc } = buildPreviewSrcdoc('<button onclick="a=\'</script><img src=x onerror=alert(1)>\'">go</button>');

		expect((srcdoc.match(/<\/script>/gi) ?? []).length).toBe(scriptTags(srcdoc).length);
		expect(srcdoc).not.toContain('</script><img');
	});

	it('a marker the model wrote is dropped', () => {
		const { srcdoc } = buildPreviewSrcdoc('<p data-pv-h="0">a</p><button onclick="x()">b</button>');

		expect((srcdoc.match(/data-pv-h="0"/g) ?? []).length).toBe(2);
		expect(srcdoc).toMatch(/<p>a<\/p>/);
	});

	it('an odd event name is dropped, not turned into code', () => {
		const { srcdoc } = buildPreviewSrcdoc('<p on"x="1">a</p><p on-click="y()">b</p>');

		expect(srcdoc).not.toContain('addEventListener("on');
	});
});
