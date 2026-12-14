import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';

/**
 * The bytes of a Word file, read in pieces and given up on the moment they pass the cap (a server that sends no Content-Length, or lies, cannot make the page
 * hold more). Null when the file is over the cap; throws when the request fails.
 */
export async function readDocxBytes(response: Response): Promise<Uint8Array | null> {
	if (!response.ok) throw new Error(`The file could not be read (${response.status}).`);

	if (!response.body) {
		const whole = new Uint8Array(await response.arrayBuffer());

		return whole.length > ASK_DOCX.MAX_FILE_BYTES ? null : whole;
	}

	const reader = response.body.getReader();
	const parts: Uint8Array[] = [];

	let size = 0;

	for (;;) {
		const { done, value } = await reader.read();

		if (done) break;

		size += value.length;

		if (size > ASK_DOCX.MAX_FILE_BYTES) {
			await reader.cancel();

			return null;
		}

		parts.push(value);
	}

	const out = new Uint8Array(size);

	let at = 0;

	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}

	return out;
}
