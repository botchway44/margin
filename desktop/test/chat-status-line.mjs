// C-363: a live reply always says what it is waiting on, and counts the wait. REAL Electron app, THROWAWAY stack with a fake model
// listed (helpers/stack-scripted.mjs); only the model's answers are scripted. Turn 1 is held 3.5 s and then asks for the time (a tool call);
// turn 2 is held 3.5 s and then answers.
// At 1440, 1024, 768 and 390 (each a new chat) it asserts STATE, not text: [data-testid=reply-status] reads data-state="waiting" and its
// data-seconds rises to 2 or more in turn 1; after the tool it is "waiting" again with data-seconds back under 2, then rises; the line does
// not move between two ticks, the screen-reader copy of it (role=status) does not change between ticks, the line is gone once the answer
// streams, and nothing overflows sideways.
import { electron } from './helpers/launch.mjs';
import { UI_RE } from './helpers/stack-scripted.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const HOLD_MS = 3500;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });

const status = (page) => page.locator('[data-testid=reply-status]');
const seconds = async (page) => Number((await status(page).first().getAttribute('data-seconds', { timeout: 1500 }).catch(() => null)) ?? NaN);
const untilSeconds = async (page, pred, ms) => {
	for (let t = 0; t < ms; t += 100) {
		if (pred(await seconds(page))) return true;
		await sleep(100);
	}
	return false;
};

async function scenario(page, width) {
	let turn = 0;
	let secondTurnSeen = false;
	const requests = [];

	await page.unroute('**/v1/chat/completions').catch(() => {});
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		const messages = body.messages ?? [];
		const isLoop = messages.some((m) => typeof m.content === 'string' && m.content.includes(`STATUS-LINE-${width}`));
		const hasToolResult = messages.some((m) => m.role === 'tool');
		requests.push({ isLoop, hasToolResult });
		if (!isLoop) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'x' } }] }) });
		turn++;
		if (hasToolResult) secondTurnSeen = true;
		await sleep(HOLD_MS);
		const call = { index: 0, id: `call_${width}`, type: 'function', function: { name: 'get_datetime', arguments: '{}' } };
		const delta = hasToolResult ? { role: 'assistant', content: 'It is time.' } : { role: 'assistant', content: '', tool_calls: [call] };
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body: chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: hasToolResult ? 'stop' : 'tool_calls' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n'
		});
	});

	await page.setViewportSize({ width, height: width < 700 ? 800 : 900 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(`What time is it? STATUS-LINE-${width}`);
	await page.getByRole('button', { name: 'Send' }).click();

	// turn 1: the line is there at once, says waiting, and its clock rises past 2
	await status(page).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
	check(`${width}: the status line shows while the first request waits`, (await status(page).count()) > 0);
	check(`${width}: it reads state "waiting"`, (await status(page).first().getAttribute('data-state').catch(() => null)) === 'waiting');
	const early = await status(page).first().innerText().catch(() => '');
	check(`${width}: no clock text while the wait is under 2 s`, (await seconds(page)) >= 2 || !early.includes('·'));
	check(`${width}: its seconds rise to 2 or more`, await untilSeconds(page, (s) => s >= 2, 3000));

	// two ticks of the same wait: the line stays put and the screen-reader text is unchanged
	const topA = (await status(page).first().boundingBox())?.y;
	const liveA = await status(page).first().locator('[role=status]').innerText().catch(() => null);
	const secA = await seconds(page);
	await untilSeconds(page, (s) => s > secA, 2000);
	const topB = (await status(page).first().boundingBox())?.y;
	const liveB = await status(page).first().locator('[role=status]').innerText().catch(() => null);
	check(`${width}: the line's top is the same across two ticks`, topA !== undefined && topA === topB);
	check(`${width}: the screen-reader text is the same across two ticks and holds no digit`, liveA !== null && liveA === liveB && !/\d/.test(liveA));

	// after the tool: waiting again, the phase clock starts over, then rises
	for (let t = 0; t < 12000 && !secondTurnSeen; t += 100) await sleep(100);
	check(`${width}: the loop made a second request after the tool`, secondTurnSeen);
	check(`${width}: the clock starts over (under 2 s) for the second wait`, await untilSeconds(page, (s) => s < 2, 1500));
	check(`${width}: the second wait is "waiting" too`, (await status(page).first().getAttribute('data-state').catch(() => null)) === 'waiting');
	check(`${width}: and its seconds rise to 2 or more`, await untilSeconds(page, (s) => s >= 2, 3500));

	// the answer streams: the line is gone
	let gone = false;
	for (let t = 0; t < 8000 && !gone; t += 200) { gone = (await status(page).count()) === 0; await sleep(200); }
	check(`${width}: the line is gone once the answer streams`, gone);
	check(`${width}: the loop used ${turn} loop requests (2 expected)`, turn === 2);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	check(`${width}: no horizontal overflow`, overflow);
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `status-line-${width}.png`) }).catch(() => {});
}

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(4000);
	for (const width of [1440, 1024, 768, 390]) await scenario(page, width);
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
