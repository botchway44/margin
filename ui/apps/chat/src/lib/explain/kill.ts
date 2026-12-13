// Ends the process a frame runs in. Only the desktop app can (the main process finds the frame by its name and ends its
// process); in a plain browser the frame is just removed. The page inside the frame has no way to call this.

/** True when the frame's process was ended. */
export async function killFrame(name: string): Promise<boolean> {
	const kill = window.desktop?.explain?.killFrame;

	if (!kill) return false;

	try {
		return (await kill(name)) === true;
	} catch {
		return false;
	}
}
