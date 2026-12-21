/**
 * Opens a picture to ask about it (docs/plans/select-and-ask.md 3.6): fetched ONCE, looked at BEFORE it is decoded (utils/picture/image-header.ts), and handed to
 * the page as an object URL of its own origin. Area and Draw cut from the very picture the person is looking at, never from a second fetch, and a canvas
 * made from it is never tainted. A picture too big, with too many pixels, or not a picture is refused with a reason and nothing is decoded.
 */
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { checkPicture, type PictureInfo, type PictureRefusal } from '#lib/utils/picture/image-header.ts';

export interface LoadedPicture {
	/** an object URL of the picture's own bytes: show this and cut from this. Revoke it when the picture is closed. */
	url: string;
	info: PictureInfo;
	animated: boolean;
	/** a key of the picture's own bytes (`h:size:hash`): a new picture at the same address is a different one */
	version: string;
}

export type LoadResult = { ok: true; picture: LoadedPicture } | { ok: false; reason: PictureRefusal | 'failed' };

export interface LoadOptions {
	/** how the address is fetched (tests; a file of an attached folder, which needs the page token) */
	fetcher?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
}

// an SVG is read whole to find its size, so the head is as long as the biggest SVG allowed
const HEAD_BYTES = ASK_PICTURE.MAX_SVG_BYTES;
const FETCH_MS = 20_000;

/** FNV-1a of the bytes: not a secret, only a way to tell one picture from another. */
function fingerprint(bytes: Uint8Array): string {
	let h = 0x811c9dc5;

	for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;

	return h.toString(16);
}

/** A data address is read in place; its length is checked first (base64 is 4 characters for 3 bytes), so a huge one is never decoded. */
function blobOfDataUrl(url: string): Blob | 'too-big' | null {
	const comma = url.indexOf(',');

	if (comma < 0) return null;

	const head = url.slice(5, comma);
	const base64 = head.includes(';base64');
	const rest = url.length - comma - 1;

	if ((base64 ? (rest * 3) / 4 : rest) > ASK_PICTURE.MAX_SOURCE_BYTES) return 'too-big';

	try {
		const bytes = base64 ? Uint8Array.from(atob(url.slice(comma + 1)), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(url.slice(comma + 1)));

		return new Blob([bytes], { type: head.split(';')[0] });
	} catch {
		return null;
	}
}

/** The body, read in pieces and given up on the moment it is over the cap: a server that sends no Content-Length (or lies) cannot make the page hold it all. */
async function readLimited(response: Response): Promise<Blob | null> {
	const type = response.headers.get('content-type') ?? '';

	if (!response.body) {
		const whole = await response.blob();

		return whole.size > ASK_PICTURE.MAX_SOURCE_BYTES ? null : whole;
	}

	const reader = response.body.getReader();
	const parts: Uint8Array<ArrayBuffer>[] = [];

	let size = 0;

	for (;;) {
		const { done, value } = await reader.read();

		if (done) break;

		size += value.length;

		if (size > ASK_PICTURE.MAX_SOURCE_BYTES) {
			await reader.cancel();

			return null;
		}

		parts.push(new Uint8Array(value));
	}

	return new Blob(parts, { type });
}

export async function loadPicture(url: string, options: LoadOptions = {}): Promise<LoadResult> {
	let blob: Blob | null;

	if (url.startsWith('data:')) {
		const made = blobOfDataUrl(url);

		if (made === 'too-big') return { ok: false, reason: 'too-big' };

		blob = made;
	} else {
		try {
			const response = await (options.fetcher ?? fetch)(url, { signal: AbortSignal.timeout(FETCH_MS) });

			if (!response.ok) return { ok: false, reason: 'failed' };

			// a file that says it is over the cap is refused before its body is read
			if (Number(response.headers.get('content-length')) > ASK_PICTURE.MAX_SOURCE_BYTES) return { ok: false, reason: 'too-big' };

			blob = await readLimited(response);
		} catch {
			return { ok: false, reason: 'failed' };
		}

		if (!blob) return { ok: false, reason: 'too-big' };
	}

	if (!blob) return { ok: false, reason: 'unreadable' };

	const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
	const verdict = checkPicture(head, blob.size);

	if (!verdict.ok) return verdict;

	// an SVG is shown as the tree that was checked (UTF-8, written out again), never as the bytes: a declared encoding cannot make the browser read other text
	if (verdict.info.type === 'svg') {
		if (verdict.info.clean === undefined) return { ok: false, reason: 'unreadable' };

		blob = new Blob([verdict.info.clean], { type: 'image/svg+xml;charset=utf-8' });
	}

	return { ok: true, picture: { animated: verdict.info.animated, info: verdict.info, url: URL.createObjectURL(blob), version: `h:${blob.size}:${fingerprint(head)}` } };
}
