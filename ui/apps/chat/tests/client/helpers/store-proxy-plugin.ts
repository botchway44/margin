import { request } from 'node:http';
import type { Plugin } from 'vite';

/**
 * `/__store/...` on the test page's own origin goes to the throwaway store (throwaway-store.ts). The port is read per
 * request: the global setup starts the store after the Vite config is loaded, so it cannot be put in a static proxy target.
 */
export function throwawayStoreProxy(): Plugin {
	return {
		configureServer(server) {
			server.middlewares.use('/__store', (req, res) => {
				const port = process.env.MARGIN_TEST_STORE_PORT;

				if (!port) {
					res.statusCode = 503;
					res.end('the throwaway chat store is not running');

					return;
				}

				const headers = { ...req.headers };

				// the store only answers pages it knows by origin; this call is server to server, so none is sent
				delete headers.origin;
				delete headers.host;

				const forward = request(
					{ headers, hostname: '127.0.0.1', method: req.method, path: req.url, port },
					(answer) => {
						res.writeHead(answer.statusCode ?? 502, answer.headers);
						answer.pipe(res);
					}
				);

				forward.on('error', () => {
					res.statusCode = 502;
					res.end('the throwaway chat store did not answer');
				});
				req.pipe(forward);
			});
		},
		name: 'throwaway-store-proxy'
	};
}
