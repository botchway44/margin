/**
 * Where a dropped or picked file lives on this Mac, kept with the attachment so the Files tab can show its folder and path. Only the desktop app can say (its bridge asks Electron
 * for the file's path); a plain browser gives the page no path, so nothing is recorded and the tab says "path not recorded". The path is text for the screen only: nothing opens a file
 * by it, and it is never part of what the model is sent (services/chat.service.ts reads named fields of each attachment).
 */
const MAX_PATH = 1000;
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/])/;

/** The recorded path of a file, or undefined: not in the desktop app, no path (a pasted picture), not an absolute path, or too long. Never throws. */
export function originOf(file: File): string | undefined {
	const pathOf = typeof window === 'undefined' ? undefined : window.desktop?.files?.pathOf;

	if (typeof pathOf !== 'function') return undefined;

	try {
		const found = pathOf(file);

		return typeof found === 'string' && found.length <= MAX_PATH && ABSOLUTE.test(found)
			? found
			: undefined;
	} catch {
		return undefined;
	}
}
