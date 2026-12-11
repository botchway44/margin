// A fake llama-server for the first-run tests: /health answers 503 for `loadMs` after it is started (the model is loading), then 200.
//   startFakeLlama({ loadMs: 3000, never: false }) -> { port, url, close() }   never: true keeps answering 503 forever (a model that cannot load)
import http from 'node:http';

export function startFakeLlama({ loadMs = 3000, never = false } = {}) {
	const born = Date.now();
	const server = http.createServer((req, res) => {
		if (req.url === '/health') {
			const ready = !never && Date.now() - born >= loadMs;

			res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify(ready ? { status: 'ok' } : { error: { message: 'Loading model', code: 503 } }));
			return;
		}
		res.writeHead(404).end();
	});

	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
		const { port } = server.address();

		resolve({ port, url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) });
	}));
}
