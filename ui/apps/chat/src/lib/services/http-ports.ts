/**
 * The app's side of the agent core's network ports (@margin/agent-core `HttpPorts`): the settings' API key, the configured llama-server address, the
 * store's page token and the run log. The core's tool code calls these; it imports none of them. A fresh object per call, so a changed setting is
 * seen at once.
 */
import { logEvent } from './runlog';
import { STORE_URL } from './remote-db';
import { describeError } from './store-error';
import type { HttpPorts } from '@margin/agent-core';
import { fetchBeautified } from '#lib/utils/api-fetch.ts';
import { getJsonHeaders } from '#lib/utils/api-headers.ts';
import { serverUrl } from '#lib/utils/server-config.ts';
import { createUiToken } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

function ports(plainFetch: boolean): HttpPorts {
	return {
		describeError,
		fetch: plainFetch ? (url, init) => fetch(url, init) : fetchBeautified,
		llamaHeaders: getJsonHeaders,
		llamaUrl: serverUrl,
		log: logEvent,
		pageToken: (signal) => uiToken.get(signal),
		resetToken: () => uiToken.reset(),
		storeUrl: STORE_URL
	};
}

/** For llama-server calls: a lost connection is said in the words apiFetch has always used. */
export const llamaPorts = (): HttpPorts => ports(false);

/** For chat-store calls: the plain `fetch`, whose errors the caller words itself. */
export const storePorts = (): HttpPorts => ports(true);
