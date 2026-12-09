// Both browsers with the REAL model and the real app: the model must open pages, fill a real form and submit it in the
// hidden browser, open a page in the visible one, and look at a screenshot, all by itself.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const mine = async () => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id)).sort((a, b) => a.timestamp - b.timestamp);
};
const calls = async () => (await mine()).filter((m) => m.toolCalls).flatMap((m) => JSON.parse(m.toolCalls).map((t) => ({ name: t.function.name, args: t.function.arguments })));
const toolText = async () => (await mine()).filter((m) => m.role === 'tool').map((m) => m.content).join('\n');
const replies = async (since) => (await mine()).filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= since - 500).map((m) => m.content).join(' ');
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	const ask = async (text, done, ms = 420000) => {
		await box.click();
		await box.fill(text);
		const t = Date.now();
		await page.keyboard.press('Enter');
		for (let i = 0; i < ms / 2000; i++) {
			await page.waitForTimeout(2000);
			const a = page.getByRole('button', { name: 'Allow once' });
			if (await a.count()) await a.first().click().catch(() => {});
			if (await done(t)) { await page.waitForTimeout(6000); return t; }
		}
		return t;
	};

	// 1. the hidden browser: a real form, filled and submitted
	const before1 = (await calls()).length;
	let t = await ask('Use your hidden (background) browser: open https://httpbin.org/forms/post, fill in the customer name "Grace Hopper", telephone "555-0199", email "grace@example.com", choose pizza size Large and the topping Bacon, put "leave at door" in the delivery instructions, submit the form, and then tell me exactly what the page says the custname was.', async (s) => /Grace Hopper/.test(await replies(s)));
	let c = (await calls()).slice(before1);
	console.log('        tools used:', c.map((x) => x.name).join(', '));
	const seen = (await toolText()).replace(/\s+/g, '');
	check('1a: it opened the page in the background browser', c.some((x) => x.name === 'browser_open') && !c.some((x) => /"where":\s*"app"/.test(x.args)));
	check('1b: it read the page and typed into fields and clicked', c.some((x) => x.name === 'browser_snapshot') && c.filter((x) => x.name === 'browser_type').length >= 3 && c.some((x) => x.name === 'browser_click'));
	check('1c: the site really received the form (name, phone, email, size, topping, note)', ['"custname":"GraceHopper"', '"custtel":"555-0199"', '"custemail":"grace@example.com"', '"size":"large"', '"topping":"bacon"', '"comments":"leaveatdoor"'].every((f) => seen.includes(f)));
	check('1d: and the model reported the right name', /Grace Hopper/.test(await replies(t)));
	await page.waitForTimeout(6000);

	// 2. the visible browser
	const before2 = (await calls()).length;
	t = await ask('Open https://example.com in the browser window I can see (the app browser, where="app"), read it, and tell me the page heading.', async (s) => /Example Domain/i.test(await replies(s)));
	c = (await calls()).slice(before2);
	console.log('        tools used:', c.map((x) => `${x.name}${/"where":\s*"app"/.test(x.args) ? '(app)' : ''}`).join(', '));
	const tabs = await app.evaluate(() => global.__desktop.agentBrowser.run('tabs', {}));
	check('2a: it opened the visible browser', c.some((x) => x.name === 'browser_open' && /"where":\s*"app"/.test(x.args)));
	check('2b: a tab really is open in the app browser window', tabs.tabs.some((x) => /example\.com/.test(x.url)));
	check('2c: and the model read the heading', /Example Domain/i.test(await replies(t)));
	await page.waitForTimeout(6000);

	// 3. vision: it must look at a screenshot
	const before3 = (await calls()).length;
	t = await ask('Take a screenshot of that example.com tab and describe what you see in it: the background colour and what the text says.', async (s) => (await replies(s)).length > 40 && (await calls()).slice(before3).some((x) => x.name === 'browser_screenshot'));
	c = (await calls()).slice(before3);
	console.log('        tools used:', c.map((x) => x.name).join(', '));
	const answer = await replies(t);
	console.log('        it said:', answer.slice(0, 200).replace(/\s+/g, ' '));
	check('3a: it took a screenshot', c.some((x) => x.name === 'browser_screenshot'));
	check('3b: and its description matches the page (white or light background; "Example Domain")', /white|light|bright/i.test(answer) && /example domain|domain/i.test(answer));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	for (const n of ['llama-sandbox-browser']) { /* the idle timer stops the container; leave it for the next run */ void n; }
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
