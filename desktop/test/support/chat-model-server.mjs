// A stand-in for llama-server that ALSO serves the built chat page, like the real one does (run.sh --path dist): /health ok, /slots, a chat completion that
// answers, and the files of the page. `node chat-model-server.mjs <port> <dist folder>`. It never loads a model and never touches 8123/8124.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [port, dist] = [Number(process.argv[2]), process.argv[3]];
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

	if (pathname === '/health') return json(200, { status: 'ok' });
	if (pathname === '/slots') return json(200, [{ id: 0, is_processing: false }]);
	if (pathname === '/props') return json(200, { model_alias: 'fake', default_generation_settings: { n_ctx: 8192 }, modalities: { vision: false } });
	if (pathname === '/v1/chat/completions' && req.method === 'POST') { req.resume(); return json(200, { choices: [{ message: { role: 'assistant', content: 'hi' } }] }); }
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);

	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });

		return fs.createReadStream(file).pipe(res);
	}
	json(200, {});
}).listen(port, '127.0.0.1');
