/** The sandbox machine's settings screen talks to the chat store through these. */
import { STORE_URL } from './remote-db';

export type SandboxMode = 'open' | 'allowlist';

export interface SandboxStatus {
	dockerUp: boolean;
	sandbox: string | null;
	proxy: string | null;
	mode: SandboxMode;
	workFolder: string;
	denied: string[];
}

async function readError(response: Response): Promise<string> {
	const body = (await response.json().catch(() => ({}))) as { error?: string };

	return body.error ?? `chat store said ${response.status}`;
}

export async function getSandboxStatus(): Promise<SandboxStatus> {
	const response = await fetch(`${STORE_URL}/api/sandbox`);

	if (!response.ok) throw new Error(await readError(response));

	return (await response.json()) as SandboxStatus;
}

async function post(path: string, body: object): Promise<void> {
	const response = await fetch(`${STORE_URL}/api/sandbox/${path}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json' },
		method: 'POST'
	});

	if (!response.ok) throw new Error(await readError(response));
}

export const setSandboxMode = (mode: SandboxMode) => post('mode', { mode });
export const resetSandbox = () => post('reset', {});
