/** The sandbox machine's settings screen talks to the chat store through these. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';

export type SandboxMode = 'open' | 'allowlist';

export interface SandboxStatus {
	dockerUp: boolean;
	sandbox: string | null;
	proxy: string | null;
	mode: SandboxMode;
	workFolder: string;
	denied: string[];
}

export async function getSandboxStatus(): Promise<SandboxStatus> {
	const response = await storeFetch(`${STORE_URL}/api/sandbox`);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as SandboxStatus;
}

async function post(path: string, body: object): Promise<void> {
	const response = await storeFetch(`${STORE_URL}/api/sandbox/${path}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json' },
		method: 'POST'
	});

	if (!response.ok) throw await storeFailure(response);
}

export const setSandboxMode = (mode: SandboxMode) => post('mode', { mode });
export const resetSandbox = () => post('reset', {});
