// Same as stack-scripted.mjs, with a STUB small model and chat-model gate: a tiny fake llama-server answers /slots (free, or busy when `stub.busy`) and
// /v1/chat/completions (`stub.reply`, the text the model observer receives as the small model's answer; `stub.status` for a server error). The store is started
// with --summary-url and --agent-url pointing at it, so the pin observer runs against the stub and never against a real model (never :8123 / :8124).
//   import { DATA, STORE, UI, UI_RE, stub } from './helpers/stack-observer.mjs';
import http from 'node:http';
import net from 'node:net';

const free = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

export const stub = { requests: [], reply: '{}', status: 200, busy: false };
const server = http.createServer((req, res) => {
	if (req.method === 'GET' && req.url?.startsWith('/slots')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify([{ id: 0, is_processing: stub.busy }]));
	let body = '';

	req.on('data', (d) => { body += d; });
	req.on('end', () => {
		if (req.method === 'POST' && req.url?.includes('/v1/chat/completions')) {
			try { stub.requests.push(JSON.parse(body)); } catch { stub.requests.push({}); }
			if (stub.status !== 200) return res.writeHead(stub.status).end();
			return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ model: 'stub', choices: [{ message: { content: stub.reply }, finish_reason: 'stop' }], usage: { prompt_tokens: 1 } }));
		}
		res.writeHead(404).end();
	});
});
const port = await free();

await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
process.env.MARGIN_STACK_STORE_ARGS = JSON.stringify(['--summary-url', `http://127.0.0.1:${port}`, '--agent-url', `http://127.0.0.1:${port}`]);
process.on('exit', () => server.close());

const stack = await import('./stack-scripted.mjs');

export const { UI, STORE, DATA, UI_RE } = stack;
