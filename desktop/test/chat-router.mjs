// C-348: a chat opened DIRECTLY (a link, a reload) while llama-server is a router. The chat page reads the model list itself, so Send is on and a message goes out;
// before, the form said "Selected model is not available" and Send stayed off. REAL Electron app, THROWAWAY stack (helpers/stack-router.mjs: /props role "router",
// one loaded model listed); never :8123 / :8124 / ~/.margin. Build the page first (cd ui/apps/chat && npm run build).
// It asserts STATE: the Send button's enabled state, and the request the scripted model received. At 1440, 1024, 768 and 390.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-router.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
const requests = [];

async function seed(label) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 3000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: 'hello', extra: [], parent: root.id, children: [], timestamp: Date.now() - 2000 };
	const reply = { id: id(), convId: conv, role: 'assistant', type: 'text', content: 'Hi there.', extra: [], parent: user.id, children: [], timestamp: Date.now() - 1000, model: 'scripted' };

	root.children.push(user.id);
	user.children.push(reply.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-chat-router-${label}`, lastModified: Date.now(), currNode: reply.id }] });
	await post('/api/messages/put', { docs: [root, user, reply] });

	return conv;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 90000 });
	page.setDefaultTimeout(30000);
	await page.route('**/v1/chat/completions', async (route) => {
		const body = JSON.parse(route.request().postData() || '{}');

		if (route.request().method() !== 'POST' || body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		requests.push(body);
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Noted.' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n' });
	});

	const props = await (await fetch(`${UI}/props`)).json().catch(() => ({}));

	check('the stack is a router (/props role)', props.role === 'router');

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const conv = await seed(String(width));

		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Hi there.').first().waitFor({ timeout: 60000 });
		const box = page.getByRole('textbox');

		await box.click();
		await box.fill(`direct ${width}`);
		const send = page.getByTestId('chat-send');

		await send.waitFor({ timeout: 10000 });
		await page.waitForTimeout(1500);
		check(`${width}: a chat opened directly on a router can send (Send is enabled)`, await send.isEnabled());
		check(`${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		if (await send.isEnabled()) await send.click();
		const sent = await (async () => { for (let t = 0; t < 15000; t += 250) { if (requests.some((r) => JSON.stringify(r.messages).includes(`direct ${width}`))) return true; await page.waitForTimeout(250); } return false; })();

		check(`${width}: the message reached the model`, sent);
	}
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
