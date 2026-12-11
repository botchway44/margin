/**
 * The chat store's page token: a random value made at each store start and given only to this app's own page
 * (GET /api/ui-token). It is kept in memory, never written anywhere, and sent as `x-margin-ui` on the routes that
 * change Google accounts or use them. It stops other websites and other programs that are not on this page's origin;
 * it does not stop a program that can load this page itself (see docs/google-connector.md).
 */
export interface UiToken {
	/** The token, fetched once and kept. */
	get(signal?: AbortSignal): Promise<string>;
	/** Forget it (the store was restarted and answers 403 to the old one). */
	reset(): void;
}

export function createUiToken(storeUrl: string, fetchFn: (url: string, init: { signal?: AbortSignal }) => Promise<Response> = (url, init) => fetch(url, init)): UiToken {
	let kept: Promise<string> | null = null;

	return {
		get(signal) {
			kept ??= fetchFn(`${storeUrl}/api/ui-token`, { signal })
				.then(async (response) => {
					const data: { token?: string } = await response.json().catch(() => ({}));

					if (!response.ok || typeof data.token !== 'string') throw new Error('the chat store would not give this page its token');

					return data.token;
				})
				.catch((error: unknown) => {
					kept = null;

					throw error;
				});

			return kept;
		},
		reset() {
			kept = null;
		}
	};
}

export const UI_TOKEN_HEADER = 'x-margin-ui';
