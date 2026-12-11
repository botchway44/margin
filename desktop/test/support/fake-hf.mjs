// A fake Hugging Face for the first-run tests: serves named byte blobs on 127.0.0.1 with Range / 206 support, and can misbehave on purpose.
//   startFakeHF({ files: { 'name.gguf': Buffer } }) -> { base, port, set(mode), close(), hits }
//   mode: { dropAt: N (cut the connection after N bytes of the next response, once), wrong: ['name'] (serve other bytes of the same size),
//           offline: true (hang up on every request), pace: ms between 64 KB pieces }
import http from 'node:http';

export function startFakeHF({ files, pace = 0 }) {
	let mode = { dropAt: null, wrong: [], offline: false, pace };
	const hits = [];
	const server = http.createServer((req, res) => {
		hits.push({ method: req.method, url: req.url, range: req.headers.range || null });
		if (mode.offline) return req.socket.destroy();
		const name = decodeURIComponent(req.url.split('?')[0].replace(/^\//, ''));
		const blob = files[name];

		if (!blob) {
			res.writeHead(404).end();
			return;
		}
		const bytes = mode.wrong.includes(name) ? Buffer.alloc(blob.length, 7) : blob; // same length, other bytes: the checksum must catch it
		const m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
		const start = m ? Number(m[1]) : 0;

		if (start >= bytes.length) {
			res.writeHead(416, { 'content-range': `bytes */${bytes.length}` }).end();
			return;
		}
		res.writeHead(m ? 206 : 200, { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': bytes.length - start, ...(m ? { 'content-range': `bytes ${start}-${bytes.length - 1}/${bytes.length}` } : {}) });
		const cut = mode.dropAt;
		const end = cut !== null ? Math.min(bytes.length, start + cut) : bytes.length;
		let at = start;
		const pump = () => {
			if (at >= end) {
				if (cut !== null && end < bytes.length) {
					mode = { ...mode, dropAt: null }; // only once: the next request (the resume) is served whole
					res.socket.destroy();
				} else res.end();
				return;
			}
			const next = Math.min(end, at + 65536);

			res.write(bytes.subarray(at, next));
			at = next;
			setTimeout(pump, mode.pace);
		};

		pump();
	});

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();

			resolve({
				port,
				base: `http://127.0.0.1:${port}`,
				hits,
				set: (next) => { mode = { ...mode, ...next }; },
				close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); })
			});
		});
	});
}
