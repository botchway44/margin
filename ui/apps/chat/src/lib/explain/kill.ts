// Ends the process a frame runs in. Only the desktop app can (the main process finds the frame by its name and ends its
// process); in a plain browser the frame is just removed. The page inside the frame has no way to call this.

let last: { at: number; name: string } | null = null;

/** True when ANOTHER frame's process was ended after `since`: this frame may only have shared that process. */
export function endedByAnother(own: string, since: number): boolean {
	return last !== null && last.name !== own && last.at >= since;
}

/** True when the frame's process was ended. */
export async function killFrame(name: string): Promise<boolean> {
	const kill = window.desktop?.explain?.killFrame;

	if (!kill) return false;

	try {
		const ended = (await kill(name)) === true;

		if (ended) last = { at: Date.now(), name };

		return ended;
	} catch {
		return false;
	}
}
