/** "Show the agent's pointer" (Settings > Tools): the desktop app keeps the setting (desktop/browser/cursor-pref.js); the page only reads and writes it. */

type Bridge = { run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> };

function bridge(): Bridge | null {
	return (typeof window === 'undefined' ? undefined : window.desktop?.browser) ?? null;
}

/** Is the setting offered here? Only the desktop app has a live browser to show a pointer in. */
export function agentPointerAvailable(): boolean {
	return bridge() !== null;
}

/** The setting now (on when the app cannot be asked: the default). */
export async function getAgentPointer(): Promise<boolean> {
	const reply = await bridge()?.run('cursorGet');

	return reply?.show !== false;
}

/** Turns it on or off; answers what the app now holds. */
export async function setAgentPointer(show: boolean): Promise<boolean> {
	const reply = await bridge()?.run('cursorSet', { show });

	return reply?.show === true;
}
