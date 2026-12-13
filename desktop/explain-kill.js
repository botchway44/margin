// Ends the process of one interactive-drawing frame (the model's page, in a sandboxed iframe) when it will not stop: an
// endless loop cannot be stopped by removing the frame. The request comes from the chat page over IPC and is checked here:
// it must come from the window's own top frame (a frame inside the page has no bridge and cannot send it), the name must be
// the shape the app gives its drawing frames, the frame must exist in this window, and it must run in a process of its own
// (a frame that shares the window's process is never killed: that would end the app).
const NAME = /^explain-[a-z0-9]{8,32}$/;

/**
 * @param {{ senderFrame: any, sender: any }} event the IPC event
 * @param {(pid: number, signal: string) => void} kill
 * @returns {{ ok: boolean, reason?: string }}
 */
function killExplainFrame(event, name, kill = process.kill) {
	const main = event.sender.mainFrame;

	if (!event.senderFrame || event.senderFrame !== main) return { ok: false, reason: 'not from the page itself' };

	if (typeof name !== 'string' || !NAME.test(name)) return { ok: false, reason: 'not a drawing frame name' };

	const target = main.framesInSubtree.find((f) => f !== main && f.name === name);

	if (!target) return { ok: false, reason: 'no such frame' };

	if (!target.osProcessId || target.osProcessId === main.osProcessId) return { ok: false, reason: 'shares the app process' };

	try {
		kill(target.osProcessId, 'SIGKILL');
	} catch {
		return { ok: false, reason: 'could not end it' };
	}

	return { ok: true };
}

module.exports = { killExplainFrame };
