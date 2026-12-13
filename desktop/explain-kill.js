// Ends the process of one interactive-drawing frame (the model's page, in a sandboxed iframe) when it will not stop: an
// endless loop cannot be stopped by removing the frame. The request comes from the chat page over IPC and is checked here:
// it must come from the window's own top frame (a frame inside the page has no bridge and cannot send it), the name must be
// the shape the app gives its drawing frames, the frame must be one RECORDED for this window, and it must run in a process of
// its own (a frame that shares the window's process is never killed: that would end the app).
//
// A frame is recorded under the name the APP gave it, at the moment it is created (or first navigates), before any script of
// the page runs. A page can rename itself (window.name = 'x'), so the kill never looks a frame up by its current name: it
// uses the frame object recorded under the original one.
const NAME = /^explain-[a-z0-9]{8,32}$/;
const recorded = new WeakMap(); // webContents -> Map(name given by the app -> WebFrameMain)

function record(webContents, frame) {
	try {
		const main = webContents.mainFrame;

		// only a frame directly under the window, with the shape of name the app gives, and the first one to hold the name
		if (!frame || frame === main || frame.parent !== main || typeof frame.name !== 'string' || !NAME.test(frame.name)) return;

		const names = recorded.get(webContents);

		if (!names.has(frame.name)) names.set(frame.name, frame);
	} catch {
		/* a frame that is already gone */
	}
}

/** Starts recording the drawing frames of `webContents`. Call once per window. */
function trackExplainFrames(webContents) {
	recorded.set(webContents, new Map());
	webContents.on('frame-created', (_event, details) => record(webContents, details && details.frame));
	webContents.on('did-start-navigation', (details) => { if (details && !details.isMainFrame) record(webContents, details.frame); });
}

/**
 * @param {{ senderFrame: any, sender: any }} event the IPC event
 * @param {(pid: number, signal: string) => void} kill
 * @returns {{ ok: boolean, reason?: string }}
 */
function killExplainFrame(event, name, kill = process.kill) {
	const main = event.sender.mainFrame;

	if (!event.senderFrame || event.senderFrame !== main) return { ok: false, reason: 'not from the page itself' };

	if (typeof name !== 'string' || !NAME.test(name)) return { ok: false, reason: 'not a drawing frame name' };

	const target = recorded.get(event.sender)?.get(name);

	if (!target) return { ok: false, reason: 'no such frame' };

	try {
		if (!target.osProcessId || target.osProcessId === main.osProcessId) return { ok: false, reason: 'shares the app process' };

		kill(target.osProcessId, 'SIGKILL');
	} catch {
		return { ok: false, reason: 'could not end it' };
	}

	return { ok: true };
}

module.exports = { killExplainFrame, trackExplainFrames };
