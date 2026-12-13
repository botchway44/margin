// The eval for interactive explanations (issue 641): scores pages a model wrote, in real headless Chromium, in the SAME locked box
// the app uses (explain/sandbox.ts) and with the SAME test (explain/judge.ts). Per page: renders, noErrors, hasControl, controlWorks
// (moving the first control changes the drawing), sizeOk. Run with node 24 (it loads the TypeScript directly).
//   node desktop/test/explain-eval.mjs --pages <folder of <id>.html>      score pages already written (offline, no model)
//   node desktop/test/explain-eval.mjs --pages <folder> --id moving-average,sine-wave
//   node desktop/test/explain-eval.mjs --generate --url http://127.0.0.1:<port> --out <folder>    ASK a model for the 20 prompts, then score
// --generate is the ONLY thing that calls a model, and it needs --url. It refuses the person's own running server (:8123 / :8124)
// unless --i-mean-the-live-server is also given: tests and CI never do that.
import { MAX_SOURCE_CHARS, buildSrcdoc } from '../../ui/apps/chat/src/lib/explain/sandbox.ts';
import { EXPLAIN_INSTRUCTIONS } from '../../ui/apps/chat/src/lib/explain/instructions.ts';
import { extractExplainBlock } from '../../ui/apps/chat/src/lib/explain/extract.ts';
import { findEndlessLoop } from '../../ui/apps/chat/src/lib/explain/endless-loop.ts';
import { judge } from '../../ui/apps/chat/src/lib/explain/judge.ts';
import { launchChromium } from './helpers/launch.mjs';
import { summarize, table } from './explain-eval/score.mjs';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const prompts = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'explain-eval/prompts.json'), 'utf8'));
const wanted = value('id')?.split(',');

async function generate(url, out) {
	if (/:(8123|8124)\b/.test(url) && !flag('i-mean-the-live-server')) throw new Error(`refusing ${url}: that is the running app's server. Start a model of your own on another port.`);

	fs.mkdirSync(out, { recursive: true });

	for (const p of prompts.filter((x) => !wanted || wanted.includes(x.id))) {
		const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'system', content: EXPLAIN_INSTRUCTIONS }, { role: 'user', content: p.prompt }], stream: false, max_tokens: 4000, temperature: 0.3 }) });
		const reply = (await response.json()).choices?.[0]?.message?.content ?? '';
		const page = extractExplainBlock(reply);

		fs.writeFileSync(path.join(out, `${p.id}.html`), page ?? '');
		console.log(`${p.id}: ${page ? `${page.length} characters` : 'no page in the reply'}`);
	}
}

/** Loads one page in the box and reports what the test sees, then tries its first control. */
async function scorePage(browser, id, source) {
	const row = { id, renders: false, noErrors: false, hasControl: false, controlWorks: false, sizeOk: source.length > 0 && source.length <= MAX_SOURCE_CHARS };
	const built = buildSrcdoc(source);
	const loop = findEndlessLoop(source);

	if (!built.ok || loop) return row;

	const page = await browser.newPage({ viewport: { width: 800, height: 700 } });

	try {
		await page.setContent('<!doctype html><body></body>');
		const report = new Promise((resolve) => {
			const errors = [];

			page.exposeFunction('__report', (m) => {
				if (m.kind === 'error') errors.push(m.message);

				if (m.kind === 'ready') setTimeout(() => resolve({ ...m, errors: [...new Set([...errors, ...m.errors])] }), 500);
			}).then(() => page.evaluate((srcdoc) => {
				const f = document.createElement('iframe');

				f.setAttribute('sandbox', 'allow-scripts');
				f.style.cssText = 'width:760px;height:600px;border:0';
				window.addEventListener('message', (e) => { if (e.source === f.contentWindow && e.data && typeof e.data === 'object') window.__report({ kind: e.data.kind, message: String(e.data.message ?? ''), errors: Array.isArray(e.data.errors) ? e.data.errors.map(String) : [], controls: Number(e.data.controls), elements: Number(e.data.elements), height: Number(e.data.height) }); });
				f.srcdoc = srcdoc;
				document.body.appendChild(f);
			}, built.srcdoc));
			setTimeout(() => resolve(null), 6000);
		});
		const r = await report;

		if (!r) return row;

		const verdict = judge({ controls: r.controls, elements: r.elements, errors: r.errors, height: r.height }, false);

		row.renders = r.elements >= 3 && r.height > 0;
		row.noErrors = r.errors.length === 0;
		row.hasControl = r.controls > 0;

		if (row.hasControl && verdict.ok) {
			const frame = (await (await page.$('iframe')).contentFrame());
			const snap = () => frame.evaluate(() => document.body.innerHTML + [...document.querySelectorAll('canvas')].map((c) => c.toDataURL()).join(''));
			const before = await snap();

			await frame.evaluate(() => {
				const range = document.querySelector('input[type=range]');

				if (range) { range.value = range.max; range.dispatchEvent(new Event('input', { bubbles: true })); range.dispatchEvent(new Event('change', { bubbles: true })); return; }

				const control = document.querySelector('button:not(:disabled), select, input');

				control?.click();
			});
			await page.waitForTimeout(200);
			row.controlWorks = (await snap()) !== before;
		}
	} finally {
		await page.close();
	}

	return row;
}

if (flag('generate')) {
	const url = value('url');
	const out = value('out');

	if (!url || !out) throw new Error('--generate needs --url <model server> and --out <folder>');

	await generate(url, out);
	args.push('--pages', out);
}

const pages = value('pages');

if (!pages) {
	console.log('usage: node desktop/test/explain-eval.mjs --pages <folder>   (see the top of this file)');
	process.exit(2);
}

const browser = await launchChromium();
const rows = [];

try {
	// every <id>.html in the folder (after --generate: every prompt, a missing page scores as all NO)
	const found = fs.readdirSync(pages).filter((f) => f.endsWith('.html')).map((f) => f.replace('.html', '')).sort();
	const ids = flag('generate') ? prompts.map((p) => p.id) : found;

	for (const id of ids.filter((x) => !wanted || wanted.includes(x))) {
		const file = path.join(pages, `${id}.html`);

		// the attack fixtures name a local address the attacks would aim at; nothing listens on it here
		rows.push(await scorePage(browser, id, fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replaceAll('__CANARY__', '9').replaceAll('__UDP__', '9').replaceAll('__TCP__', '9') : ''));
	}
} finally {
	await browser.close();
}
console.log(table(rows));
const s = summarize(rows);

console.log(`\n${s.passing.length} of ${s.total} pages pass every check. ${Object.entries(s.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
